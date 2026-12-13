-- Profile role assignments and audit writes are backend-controlled.
revoke update on public.user_profiles from public, anon, authenticated;
grant update (full_name) on public.user_profiles to authenticated;

revoke insert, update, delete, truncate on public.agent_action_logs from public, anon, authenticated;
grant select on public.agent_action_logs to authenticated;
grant select, insert, update on public.agent_action_logs to service_role;
revoke execute on function public.append_agent_action(uuid, text, jsonb) from public, anon, authenticated;
grant execute on function public.append_agent_action(uuid, text, jsonb) to service_role;
