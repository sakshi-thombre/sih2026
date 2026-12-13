'use client';

import { useEffect, useRef, useState, type FormEvent } from 'react';
import Markdown from 'react-markdown';
import { Activity, ArrowRight, ArrowUpRight, BookOpen, ClipboardCheck, FileSearch, FileText, FolderOpen, LayoutGrid, LogOut, Play, Search, ShieldCheck, Upload } from 'lucide-react';
import { ApiError, cancelRun, createRun, getRun, getRunActions, TERMINAL_STATUSES, type AgentRun, type RunAction } from '@/lib/agentClient';
import { searchDocuments, uploadDocument, type SearchResult } from '@/lib/documentsClient';
import { Brand, SessionGate, type Account, type Unit } from './sessionGate';

const SAMPLE = 'unit-3-shift-note.txt';
const PRESETS = [
  { name: 'Shift handover', detail: 'Trace a maintenance ticket to its source.', icon: FileSearch, tone: 'lime', prompt: 'Using the uploaded Unit 3 shift note, summarize M-204, name its follow-up owner, and cite the source.' },
  { name: 'Incident briefing', detail: 'Summarize recent safety incidents for your unit.', icon: Activity, tone: 'sand', prompt: 'Summarize recent safety incidents in the incident records available to my account.' },
  { name: 'SOP review', detail: 'Find deviations and documented follow-up.', icon: BookOpen, tone: 'mint', prompt: 'Find recorded SOP deviations in the indexed documents, summarize their follow-up and cite the sources.' },
  { name: 'Pre-startup review', detail: 'Draft a checklist from indexed requirements.', icon: ClipboardCheck, tone: 'lilac', prompt: 'Draft a pre-startup checklist from indexed requirements and cite the sources.' },
];
const NAVIGATION = [
  { id: 'run', label: 'Workbench', icon: LayoutGrid },
  { id: 'documents', label: 'Documents', icon: FolderOpen },
  { id: 'templates', label: 'Task templates', icon: BookOpen },
] as const;
const EVENT_NAMES: Record<string, string> = {
  run_created: 'Task queued', run_started: 'Agent started', tool_requested: 'Tool requested',
  tool_completed: 'Tool completed', tool_failed: 'Tool failed', run_completed: 'Report ready',
  run_failed: 'Run failed', run_cancelled: 'Run cancelled',
};

function errorText(error: unknown) {
  return error instanceof Error ? error.message : 'The request could not be completed.';
}

function Source({ name, detail, body }: { name: string; detail?: string; body: string }) {
  return <details className="source"><summary><FileText size={15} />{name}{detail && ` · ${detail}`}<ArrowUpRight size={15} /></summary><p>{body}</p></details>;
}

export default function Page() {
  return <SessionGate>{(account, units, signOut) => <Workspace account={account} units={units} signOut={signOut} />}</SessionGate>;
}

function Workspace({ account, units, signOut }: { account: Account; units: Unit[]; signOut: () => void }) {
  const [tab, setTab] = useState<(typeof NAVIGATION)[number]['id']>('run');
  const [task, setTask] = useState('');
  const [runId, setRunId] = useState<string>();
  const [report, setReport] = useState<AgentRun>();
  const [actions, setActions] = useState<RunAction[]>([]);
  const [busy, setBusy] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [runError, setRunError] = useState('');
  const [copyStatus, setCopyStatus] = useState('');
  const [file, setFile] = useState<File>();
  const [sample, setSample] = useState(false);
  const [unit, setUnit] = useState(account.unit_id ?? '');
  const [indexing, setIndexing] = useState(false);
  const [indexed, setIndexed] = useState(false);
  const [uploadError, setUploadError] = useState('');
  const [query, setQuery] = useState('');
  const [searching, setSearching] = useState(false);
  const [results, setResults] = useState<SearchResult[]>();
  const [searchError, setSearchError] = useState('');
  const editor = useRef<HTMLTextAreaElement>(null);
  const manager = account.role === 'manager';
  const scope = manager ? 'All units' : units.find((item) => item.id === account.unit_id)?.name ?? 'Unassigned unit';

  useEffect(() => {
    if (!runId || !busy) return;
    let active = true;
    let retries = 0;
    let timer: ReturnType<typeof setTimeout>;
    const id = runId;
    async function poll() {
      try {
        const next = await getRun(id);
        if (!active) return;
        retries = 0;
        setReport(next);
        const log = await getRunActions(id).catch(() => null);
        if (!active) return;
        if (log) setActions(log);
        if (TERMINAL_STATUSES.includes(next.status)) {
          setBusy(false);
          if (next.status === 'failed') setRunError(next.error_message ?? 'The agent run failed.');
          return;
        }
        timer = setTimeout(poll, 1500);
      } catch (error) {
        if (!active) return;
        if (error instanceof ApiError && (error.status === 0 || error.status === 429 || error.status >= 500) && retries < 4) {
          timer = setTimeout(poll, 1500 * 2 ** retries);
          retries += 1;
          return;
        }
        setRunError(errorText(error));
        setBusy(false);
      }
    }
    void poll();
    return () => { active = false; clearTimeout(timer); };
  }, [runId, busy]);

  function navigate(next: typeof tab) { setTab(next); window.scrollTo(0, 0); }
  function pick(text: string) { setTask(text); setTab('run'); requestAnimationFrame(() => editor.current?.focus()); }
  function choose(next?: File, isSample = false) { setFile(next); setSample(isSample); setIndexed(false); setUploadError(''); }

  async function selectSample() {
    navigate('documents');
    choose();
    setIndexing(true);
    try {
      const response = await fetch('/demo/' + SAMPLE);
      if (!response.ok) throw new Error('Sample document unavailable.');
      choose(new File([await response.blob()], SAMPLE, { type: 'text/plain' }), true);
    } catch (error) { setUploadError(errorText(error)); }
    finally { setIndexing(false); }
  }

  async function runTask(event: FormEvent) {
    event.preventDefault();
    if (busy || !task.trim()) return;
    setRunId(undefined); setReport(undefined); setActions([]); setRunError(''); setCopyStatus(''); setBusy(true);
    try { setRunId((await createRun(task.trim())).run_id); }
    catch (error) { setRunError(errorText(error)); setBusy(false); }
  }

  async function cancel() {
    if (!runId || cancelling) return;
    setCancelling(true);
    try { await cancelRun(runId); }
    catch (error) { if (!(error instanceof ApiError && error.status === 409)) setRunError(errorText(error)); }
    finally { setCancelling(false); }
  }

  async function upload(event: FormEvent) {
    event.preventDefault();
    if (!file || indexing || !unit) return;
    setIndexing(true); setUploadError(''); setIndexed(false);
    try { await uploadDocument(file, manager ? unit : undefined); setIndexed(true); }
    catch (error) { setUploadError(errorText(error)); }
    finally { setIndexing(false); }
  }

  async function search(event: FormEvent) {
    event.preventDefault();
    if (!query.trim() || searching) return;
    setSearching(true); setSearchError(''); setResults(undefined);
    try { setResults(await searchDocuments(query.trim())); }
    catch (error) { setSearchError(errorText(error)); }
    finally { setSearching(false); }
  }

  const templates = <div className="task-cards">{PRESETS.map(({ name, detail, icon: Icon, tone, prompt }) =>
    <button type="button" key={name} className="task-card" disabled={busy} onClick={() => pick(prompt)}>
      <span className={`task-icon tone-${tone}`}><Icon size={18} /></span><ArrowUpRight size={16} className="task-arrow" /><strong>{name}</strong><span className="task-description">{detail}</span>
    </button>)}</div>;

  return <div className="workbench-shell">
    <aside className="sidebar">
      <Brand /><nav aria-label="Workspace" className="workspace-nav">{NAVIGATION.map(({ id, label, icon: Icon }) =>
        <button key={id} type="button" aria-current={tab === id ? 'page' : undefined} onClick={() => navigate(id)}><Icon size={18} />{label}</button>)}</nav>
      <div className="sidebar-footer"><div className="scope-card"><ShieldCheck size={18} /><span><strong>{scope}</strong><small>{account.role} access</small></span></div><div className="side-runtime">On-premise workspace</div></div>
    </aside>
    <div className="workspace">
      <header className="topbar"><div className="breadcrumbs">Workspace <strong>{NAVIGATION.find((item) => item.id === tab)?.label}</strong></div>
        <div className="identity"><div><strong>{account.full_name}</strong><small>{scope}</small></div><button className="icon-button" onClick={signOut} aria-label="Sign out"><LogOut size={17} /></button></div>
      </header>
      <main className="workspace-main">
        {tab === 'run' && <>
          <section className="hero"><div className="hero-content"><p className="eyebrow hero-eyebrow"><span /> Smart India Hackathon 2026 · SIH26117</p><h1>Operational<br /><em>intelligence.</em></h1><p>Turn plant documents into cited reports with an on-premise AI agent.</p><button className="hero-link" disabled={indexing} onClick={selectSample}>Try the sample workflow <ArrowUpRight size={15} /></button></div><div className="hero-caption"><Activity size={19} /> LOCAL INFERENCE · OLLAMA / QWEN3</div></section>
          <div className="work-grid">
            <div className="main-column">
              <form className="panel composer" onSubmit={runTask}>
                <div className="panel-heading"><div className="panel-heading-title"><Play size={17} /><h2>New task</h2></div><span className="composer-label">AGENT REQUEST</span></div>
                <label className="sr-only" htmlFor="task">Task</label><textarea id="task" ref={editor} maxLength={8000} rows={3} value={task} onChange={(event) => setTask(event.target.value)} placeholder="What would you like to investigate?" />
                <div className="composer-footer"><span>Reference an indexed document for citations.</span><div>{runId && busy && <button className="quiet-button" type="button" disabled={cancelling} onClick={cancel}>Cancel</button>}<button className="primary-button" disabled={busy || !task.trim()}>{busy ? 'Running…' : 'Run task'}</button></div></div>
              </form>
              <section className="panel report-panel">
                <div className="panel-heading"><div className="panel-heading-title"><FileText size={18} /><h2>Generated report</h2></div>{report?.answer && <button className="quiet-button" onClick={async () => { try { await navigator.clipboard.writeText(report.answer!); setCopyStatus('Copied.'); } catch { setCopyStatus('Select the report text to copy it.'); } }}>Copy report</button>}</div>
                {report?.answer ? <div className="report-body">
                  <div className="report-meta"><span className="tag tone-mint">Draft for review</span><span role="status">{copyStatus}</span></div>
                  <div className="prose"><Markdown allowedElements={['p', 'h1', 'h2', 'h3', 'ol', 'ul', 'li', 'em', 'strong', 'blockquote', 'pre', 'code', 'hr', 'br']} skipHtml unwrapDisallowed>{report.answer}</Markdown></div>
                  {!!report.sources?.length && <div className="report-section"><h3>Sources</h3>{report.sources.map((source, index) => <Source key={index} name={String(source.filename ?? 'Indexed document')} detail={source.page_number != null ? `page ${source.page_number}` : source.chunk_index != null ? `chunk ${source.chunk_index}` : undefined} body={String(source.text ?? '')} />)}</div>}
                </div> : <div className="report-placeholder" role={runError ? 'alert' : 'status'}><span className="empty-icon"><FileText size={22} /></span><strong>{busy ? 'Preparing your report' : report?.status === 'cancelled' ? 'Task cancelled' : runError ? 'Report unavailable' : 'Your report will appear here'}</strong><p>{runError || (busy ? 'Follow the run in Agent actions.' : 'Run a task to review the result and its sources.')}</p></div>}
              </section>
            </div>
            <div className="support-column">
              <section className="panel activity-panel">
                <div className="panel-heading"><div className="panel-heading-title"><Activity size={18} /><h2>Agent actions</h2></div><span className={`status-pill ${report?.status ?? ''}`}><i />{report?.status ?? (busy ? 'Queued' : 'Standby')}</span></div>
                {actions.length ? <ol className="timeline">{actions.map((action, index) => <li key={index}><span className="timeline-dot">·</span><div><strong>{EVENT_NAMES[action.event_type] ?? action.event_type}</strong>{typeof action.metadata?.tool_name === 'string' && <p>{action.metadata.tool_name.replaceAll('_', ' ')}</p>}</div><time dateTime={action.timestamp}>{new Date(action.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</time></li>)}</ol> :
                  <div className="activity-idle"><span className="empty-icon"><Activity size={20} /></span><strong>{busy ? 'Waiting for activity' : 'No activity yet'}</strong><p>Run a task to see the tool calls and outcomes.</p></div>}
              </section>
            </div>
          </div>
          <section className="quick-tasks"><div className="section-title"><h2>Start from a template</h2></div>{templates}</section>
        </>}
        {tab === 'documents' && <>
          <div className="section-intro"><span className="task-icon tone-lime"><FolderOpen size={21} /></span><h1>Documents<span>.</span></h1><p>Index reference material and search the passages available to your unit.</p></div>
          <div className="document-grid">
            <form className="panel document-panel" onSubmit={upload}>
              <div className="panel-heading"><div className="panel-heading-title"><Upload size={18} /><h2>Upload a document</h2></div></div>
              <div className="document-content">
                <label className="file-zone"><span className="empty-icon"><Upload size={20} /></span><strong>{file?.name ?? 'Choose a file'}</strong><span>TXT, DOCX, or PDF with selectable text · up to 20 MB</span>
                  <input aria-label="Document" className="sr-only" type="file" accept=".txt,.docx,.pdf" disabled={indexing} onChange={(event) => choose(event.target.files?.[0])} /></label>
                {manager && <label className="field">Target unit<select value={unit} disabled={indexing} onChange={(event) => { setUnit(event.target.value); setIndexed(false); }}><option value="">Select a unit</option>{units.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>}
                <div className="document-controls"><button type="button" className="quiet-button" disabled={indexing} onClick={selectSample}>Use sample document</button><button className="primary-button" disabled={!file || !unit || indexing}>{indexing ? 'Working…' : 'Upload'}</button></div>
                {uploadError && <p className="feedback error" role="alert">{uploadError}</p>}
                {indexed && <div className="feedback success" role="status"><span>Uploaded.</span>{sample && <button type="button" className="text-button" onClick={() => pick(PRESETS[0].prompt)}>Open sample task <ArrowRight size={14} /></button>}</div>}
              </div>
            </form>
            <form className="panel document-panel" onSubmit={search}>
              <div className="panel-heading"><div className="panel-heading-title"><Search size={18} /><h2>Search documents</h2></div></div>
              <div className="document-content"><div className="search-field"><input aria-label="Search indexed documents" placeholder="Search by topic, phrase, or ticket number" value={query} onChange={(event) => setQuery(event.target.value)} /><button className="primary-button" disabled={searching || !query.trim()}>{searching ? 'Searching…' : 'Search'}</button></div>
                {searchError && <p className="feedback error" role="alert">{searchError}</p>}
                {results?.length === 0 && <p role="status" className="muted-note">No results.</p>}
                {results?.map((result) => <Source key={result.chunk_id} name={result.filename} detail={result.page_number != null ? `page ${result.page_number}` : `chunk ${result.chunk_index}`} body={result.text} />)}
              </div>
            </form>
          </div>
        </>}
        {tab === 'templates' && <><div className="section-intro"><span className="task-icon tone-lime"><BookOpen size={21} /></span><h1>Task templates<span>.</span></h1><p>Choose a prompt and tailor it to your documents or unit.</p></div>{templates}</>}
      </main>
    </div>
  </div>;
}
