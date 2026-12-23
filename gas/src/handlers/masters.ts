// 画面の候補（部門・担当者の名前・出荷方法）と、部門ごとの設定。
import type { Deps } from '../core/deps';
import { hasRole } from '../core/permissions';
import { AppError } from '../core/types';
import type { AuthContext } from './auth';

export function getMasters(deps: Deps) {
  const departments = deps.db.departments
    .all()
    .sort((a, b) => a.sort - b.sort)
    .map(({ id, name, color, defaultShippingMethod }) => ({ id, name, color, defaultShippingMethod: defaultShippingMethod ?? '' }));
  // 無効になった人も、過去のタスクの担当者名を出すために返す（選べるのは active な人だけ）
  const staff = deps.db.staff
    .all()
    .map((s) => ({ id: s.id, name: s.name, departments: s.departments, active: s.active }));
  // 使わなくなった出荷方法も、過去のタスクの表示のために返す（選べるのは active なものだけ）
  const shippingMethods = deps.db.shippingMethods
    .all()
    .sort((a, b) => a.sort - b.sort)
    .map(({ id, name, active }) => ({ id, name, active }));
  return { departments, staff, shippingMethods, push: deps.push ?? null };
}

/**
 * 部門ごとに、登録画面で最初に選んでおく出荷方法を決める（例：果樹はヤマト）。
 * 管理者はどの部門でも、主担当は自分の部門だけ変えられる（2026-12-21 岡宗さんの指示）。
 */
export function setDefaultShippingMethod(deps: Deps, ctx: AuthContext, payload: unknown) {
  const p = (payload ?? {}) as Record<string, unknown>;
  const dept = typeof p.department === 'string' ? deps.db.departments.find((d) => d.id === p.department) : undefined;
  if (!dept) throw new AppError('VALIDATION', '部門を選んでください');
  if (!hasRole(ctx.staff.role, 'admin') && !ctx.staff.departments.includes(dept.id)) {
    throw new AppError('FORBIDDEN', '自分の部門の設定だけ変えられます');
  }
  const method = typeof p.shippingMethod === 'string' ? p.shippingMethod : '';
  if (method && !deps.db.shippingMethods.find((m) => m.id === method && m.active)) {
    throw new AppError('VALIDATION', '出荷方法の指定が正しくありません');
  }
  const before = dept.defaultShippingMethod ?? '';
  if (before !== method) {
    deps.db.departments.update(dept.id, { defaultShippingMethod: method });
    deps.db.auditLog.insert({
      at: deps.now().toISOString(),
      who: ctx.actor.id,
      action: 'settings.defaultShippingMethod',
      taskId: '',
      before: JSON.stringify({ department: dept.id, shippingMethod: before }),
      after: JSON.stringify({ department: dept.id, shippingMethod: method }),
    });
  }
  return { department: dept.id, defaultShippingMethod: method };
}
