-- The village (village.ts groupIdFor): a group's id is made from its hub's address and this random
-- nonce, which the hub sends with the group. A member checks the id against the hub's address, so no
-- other family can claim a group's id first on a member's server. Ours only (NULL: someone else's
-- group, or one made before this).
ALTER TABLE village_groups ADD COLUMN nonce TEXT;
