-- Five-match review (docs/PLAN.md → Gotchas: "Pressure invites junk"). Per closed match: the share
-- of players who answered every teammate within 48 hours of over, and the share of answers that
-- were "didn't see enough". Under 70% on time → switch rating_gate to 'hard'; over 30% unseen →
-- the pressure is too high. Run it in the Supabase SQL editor.
select * from private.rating_health();
