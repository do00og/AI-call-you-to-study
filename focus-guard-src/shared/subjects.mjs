// Presets are local to this installation. Editing them never rewrites existing sessions.
export function editSubjects(list, action, name, extra) {
  const clean = value => typeof value === 'string' ? value.trim() : '';
  name = clean(name);
  if (!name || name.length > 80) throw Error('科目名需为 1 到 80 个字符');
  const index = list.findIndex(s => s.name === name);
  const next = list.slice();
  if (action === 'subject-save') {
    if (index < 0 && list.length >= 100) throw Error('最多保存 100 个科目');
    if (extra !== undefined && (typeof extra !== 'string' || extra.length > 1000)) throw Error('关键词不能超过 1000 个字符');
    const keywords = extra === undefined ? list[index]?.keywords || [] :
      [...new Set(extra.split(/[,，、]/).map(clean).filter(Boolean))];
    next[index < 0 ? list.length : index] = { name, keywords };
  } else {
    if (index < 0) throw Error('科目不存在');
    if (action === 'subject-delete') next.splice(index, 1);
    else if (action === 'subject-rename') {
      const to = clean(extra);
      if (!to || to.length > 80 || list.some(s => s.name === to)) throw Error('新科目名为空、过长或已存在');
      next[index] = { ...list[index], name: to };
    } else throw Error('不支持的科目操作');
  }
  return next;
}
