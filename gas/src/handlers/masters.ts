// 画面の候補（部門・担当者の名前・出荷方法）。
import type { Deps } from '../core/deps';

export function getMasters(deps: Deps) {
  const departments = deps.db.departments
    .all()
    .sort((a, b) => a.sort - b.sort)
    .map(({ id, name, color }) => ({ id, name, color }));
  const staff = deps.db.staff
    .all()
    .filter((s) => s.active)
    .map((s) => ({ id: s.id, name: s.name, departments: s.departments }));
  const shippingMethods = deps.db.shippingMethods
    .all()
    .filter((m) => m.active)
    .sort((a, b) => a.sort - b.sort)
    .map(({ id, name }) => ({ id, name }));
  return { departments, staff, shippingMethods };
}
