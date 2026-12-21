-- Item validation calls plain_text by qualified name under the writer's role.
-- Only the four validation/calculation helpers have EXECUTE for authenticated.
grant usage on schema private to authenticated;
