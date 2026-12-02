-- Admins can't change anyone else's profile (Jerry, 2026-12-02). Their only way to do that was
-- removing someone's photo; that function goes. A player still removes their own with
-- remove_avatar(). Name, role and photo stay owner-only (set_display_name, set_my_kind,
-- bump_avatar, remove_avatar, and the own-file storage policy).
drop function if exists public.admin_remove_avatar(uuid);
