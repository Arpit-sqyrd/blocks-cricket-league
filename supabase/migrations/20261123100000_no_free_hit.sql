-- No free hit after a no ball (Jerry, 2026-11-19). The office game doesn't play free hits: after a
-- no ball the next ball is a normal ball and the batter can be out any way. The no ball itself
-- still allows only a run out. The logic stays behind the existing app_config switch, so turning
-- it back on is one config change.
update public.app_config set value = 'false' where key = 'free_hit';

-- An innings in progress may be sitting on a free hit right now; clear it.
update public.innings set free_hit = false where ended_at is null and free_hit;
