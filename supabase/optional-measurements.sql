-- Waist, arm and leg are optional (owner decision, after M7). An empty field is saved as 0.
-- The columns stay "not null"; only the range rules now also allow 0. Already applied to the project.
alter table public.profiles
  drop constraint profiles_waist_cm_check,
  add constraint profiles_waist_cm_check check (waist_cm = 0 or waist_cm between 40 and 200),
  drop constraint profiles_arm_cm_check,
  add constraint profiles_arm_cm_check check (arm_cm = 0 or arm_cm between 15 and 70),
  drop constraint profiles_leg_cm_check,
  add constraint profiles_leg_cm_check check (leg_cm = 0 or leg_cm between 25 and 100);
