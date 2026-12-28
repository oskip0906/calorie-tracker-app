// Complete fixed calls for the Hub allowlist. Parameters are positional
// values only. Never accept SQL, mode or an audience from the browser.
export const friendSql = {
  list: {
    mode: "read",
    sql: [
      `SELECT (SELECT name FROM api.friend_names WHERE member=auth.subject() AND zone IS NOT NULL) AS username,
        (SELECT version FROM api.friend_members WHERE member=auth.subject()) AS membership,
        coalesce(jsonb_agg(peer ORDER BY name) FILTER (WHERE state='pending' AND NOT sent),'[]') AS incoming,
        coalesce(jsonb_agg(peer ORDER BY name) FILTER (WHERE state='pending' AND sent),'[]') AS outgoing,
        coalesce(jsonb_agg(peer ORDER BY name) FILTER (WHERE state='friends'),'[]') AS friends,
        coalesce(jsonb_agg(peer ORDER BY name) FILTER (WHERE state='blocked' AND sent),'[]') AS blocks
      FROM (
        SELECT p.state,p.sender=auth.subject() AS sent,coalesce(n.name,p.blocked_name) AS name,
          jsonb_build_object('id',p.id,'name',coalesce(n.name,p.blocked_name)) AS peer
        FROM api.friend_pairs p LEFT JOIN api.friend_names n
          ON n.member=CASE WHEN p.sender=auth.subject() THEN p.recipient ELSE p.sender END
          AND n.zone IS NOT NULL
        WHERE api.friend_allowed(p.sender,p.recipient,$1::jsonb)
      ) visible`,
    ],
  },
  action: {
    mode: "default",
    sql: ["INSERT INTO api.friend_actions(op,kind,args) VALUES($1,$2,$3::jsonb) RETURNING applied"],
  },
  disconnect: {
    mode: "delete",
    sql: [
      "SELECT pg_advisory_xact_lock(693003)",
      `DELETE FROM api.friend_pairs WHERE id=$1 AND api.friend_allowed(sender,recipient,$2::jsonb)
        AND CASE $3::text
          WHEN 'remove' THEN state='friends'
          WHEN 'decline' THEN state='pending' AND recipient=auth.subject()
          WHEN 'withdraw' THEN state='pending' AND sender=auth.subject()
          WHEN 'unblock' THEN state='blocked' AND sender=auth.subject()
          WHEN 'block' THEN state IN ('pending','friends')
          ELSE false END`,
      `DELETE FROM api.friend_members WHERE member=auth.subject() AND version=$1
        AND api.friend_allowed(member,member,$2::jsonb) AND $3::text='leave'`,
    ],
  },
  history: {
    mode: "default",
    sql: [
      "SELECT 1 AS admitted FROM api.friend_pairs WHERE id=$1 AND state='friends' AND api.friend_allowed(sender,recipient,$2::jsonb) FOR SHARE",
      // One snapshot per page. Keep the lower bound independent
      // of the request date so a future lookback limit can be applied here.
      `SELECT c.name,c.today::text,
        (SELECT goal FROM api.friend_entries WHERE publisher=c.member AND goal IS NOT NULL) AS goal,
        (SELECT sum(kcal)::float8 FROM api.friend_entries WHERE publisher=c.member AND goal IS NULL
          AND occurred_at >= ((c.today-1)::timestamp AT TIME ZONE 'UTC')
          AND occurred_at < ((c.today+2)::timestamp AT TIME ZONE 'UTC')
          AND (occurred_at AT TIME ZONE c.zone)::date=c.today) AS logged,
        report.days,report.meals
      FROM (
        SELECT n.name,n.member,n.zone,(statement_timestamp() AT TIME ZONE n.zone)::date AS today,
          date '0001-01-01' AS earliest
        FROM api.friend_pairs p JOIN api.friend_names n
          ON n.member=CASE WHEN p.sender=auth.subject() THEN p.recipient ELSE p.sender END
        WHERE p.id=$1 AND p.state='friends' AND n.zone IS NOT NULL AND api.friend_allowed(p.sender,p.recipient,$2::jsonb)
      ) c
      CROSS JOIN LATERAL (SELECT coalesce($3::date,c.today) AS last_day) calendar
      CROSS JOIN LATERAL (
        WITH week AS MATERIALIZED (
          SELECT source,occurred_at,(occurred_at AT TIME ZONE c.zone)::date AS d,kcal
          FROM api.friend_entries WHERE publisher=c.member AND goal IS NULL
            AND occurred_at >= ((last_day-7)::timestamp AT TIME ZONE 'UTC')
            AND occurred_at < ((last_day+2)::timestamp AT TIME ZONE 'UTC')
            AND (occurred_at AT TIME ZONE c.zone)::date BETWEEN last_day-6 AND last_day
        ), totals AS (SELECT d,sum(kcal) AS kcal,count(*) AS n FROM week GROUP BY d),
        page AS (SELECT * FROM week ORDER BY occurred_at DESC,source DESC LIMIT least($4::int,10) OFFSET $5)
        SELECT (SELECT jsonb_agg(jsonb_build_object('date',last_day-i,'count',coalesce(n,0),'kcal',kcal) ORDER BY i DESC)
            FROM generate_series(0,6) i LEFT JOIN totals ON d=last_day-i) AS days,
          coalesce((SELECT jsonb_agg(jsonb_build_object('date',p.d,'kcal',p.kcal,'items',e.items)
              ORDER BY p.occurred_at DESC,p.source DESC)
            FROM page p JOIN api.friend_entries e USING(source)), '[]') AS meals
      ) report WHERE last_day BETWEEN c.earliest+6 AND c.today`,
    ],
  },
} as const;
