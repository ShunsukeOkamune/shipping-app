// 画面の候補（部門・担当者の名前・出荷方法）。
import type { Deps } from '../core/deps';

export function getMasters(deps: Deps) {
  const departments = deps.db.departments
    .all()
    .sort((a, b) => a.sort - b.sort)
    .map(({ id, name, color }) => ({ id, name, color }));
  // 無効になった人も、過去のタスクの担当者名を出すために返す（選べるのは active な人だけ）
  const staff = deps.db.staff
    .all()
    .map((s) => ({ id: s.id, name: s.name, departments: s.departments, active: s.active }));
  // 使わなくなった出荷方法も、過去のタスクの表示のために返す（選べるのは active なものだけ）
  const shippingMethods = deps.db.shippingMethods
    .all()
    .sort((a, b) => a.sort - b.sort)
    .map(({ id, name, active }) => ({ id, name, active }));
  return { departments, staff, shippingMethods };
}
