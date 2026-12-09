// No Node imports: shared with the browser demo.
import type { PlanOption, PlanSelection } from './types.js';

/** Soonest first; plans without a date last. */
export function sortPlans(options: PlanOption[]): PlanOption[] {
  return [...options].sort((a, b) => (a.date ?? '9999').localeCompare(b.date ?? '9999') || a.serviceTypeName.localeCompare(b.serviceTypeName));
}

/**
 * Which plan to show: the picked one while it is still upcoming, otherwise the next service
 * (only from the service type set in Settings, when one is set).
 */
export function choosePlan(options: PlanOption[], selection: PlanSelection, onlyTypeId = ''): { plan: PlanOption | null; pinned: boolean } {
  const picked = selection && options.find((o) => o.planId === selection.planId && o.serviceTypeId === selection.serviceTypeId);
  if (picked) return { plan: picked, pinned: true };
  const auto = options.find((o) => !onlyTypeId || o.serviceTypeId === onlyTypeId) ?? null;
  return { plan: auto, pinned: false };
}

