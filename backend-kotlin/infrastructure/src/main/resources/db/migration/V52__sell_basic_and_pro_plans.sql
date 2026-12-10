-- 운영자 결정(2026-12-10): Start·Basic·Pro 세 플랜을 모두 판다.
-- V25 가 활성 주기를 Start 하나로 모으면서 좁혀 둔 CHECK 를 카탈로그와 다시 맞춘다.
-- 기존 행은 건드리지 않는다 — 제약만 넓히는 변경이라 backfill 할 것이 없다.

ALTER TABLE workspace_subscriptions DROP CONSTRAINT workspace_subscriptions_plan_id_check;

ALTER TABLE workspace_subscriptions
    ADD CONSTRAINT workspace_subscriptions_plan_id_check CHECK (plan_id IN ('start', 'basic', 'pro'));
