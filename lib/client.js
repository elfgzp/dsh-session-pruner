/* dsh-session-pruner client bundle — GUI 列表同步（dirty-flag 主路径 + 定时兜底）。
 *
 * 0.4.0 兼容说明：上游自定义设置卡片依赖 `settings.plugin.item` 槽与
 * `settingsScope` 服务，两者在 0.4.0 已被移除；配置表单改由 Host 的
 * `Config` + `.volatile()` 自动投影，因此本文件不再注册任何设置卡片。
 * 只保留会话列表刷新：dirty-flag 变更驱动为主，定时兜底为辅。
 */
window.__ModuleLoader__.load({
  id: 'dsh-session-pruner',
  factory: () => {
    var module = { exports: {} };
    var exports = module.exports;
    Object.defineProperty(exports, Symbol.toStringTag, { value: 'Module' });

    function apply(ctx) {
      // 会话列表同步：host 自动清理冷会话后，磁盘状态变了但 GUI 列表不感知。
      // 1) sessions.refreshList() 刷新主会话列表 summaries（侧边栏、计数等）；
      // 2) sessions.refreshSubagents(parent) 刷新每个已知父会话的子代理目录
      //    catalogs，否则已归档的可续子代理条目会永远陈留在面板里。
      const refresh = async (extraParents) => {
        try {
          const svc = ctx.get && ctx.get('sessions');
          if (!svc) return;
          const parents = new Set();
          try {
            const snap = svc.list && svc.list.getSnapshot && svc.list.getSnapshot();
            const byId = snap && snap.byId;
            if (byId) for (const s of Object.values(byId)) {
              if (s.origin === 'subagent' && s.parentId) parents.add(s.parentId);
            }
            if (snap && snap.current && byId && !byId[snap.current]) parents.add(snap.current);
          } catch (e) { /* 快照不可用时跳过目录刷新 */ }
          if (Array.isArray(extraParents)) for (const pid of extraParents) {
            if (pid) parents.add(pid);
          }
          // 目录先刷新、列表再重建，避免 refreshList 先返回时 catalogs 还是旧数据。
          if (typeof svc.refreshSubagents === 'function') {
            await Promise.all([...parents].map((pid) => svc.refreshSubagents(pid)));
          }
          if (typeof svc.refreshList === 'function') await svc.refreshList();
        } catch (e) {
          console.error('[dsh-session-pruner] refresh failed', e);
        }
      };

      // 定时兜底（dirty-flag 路由不可用 / 事件丢失时仍能收敛）。
      window.setTimeout(refresh, 5000);
      window.setInterval(refresh, 30 * 1000);

      // dirty-flag 变更驱动刷新（主路径）：host 每次归档写内存变更日志
      // （单调 seq）；client 每 3s 打一个极轻的 HTTP 路由，只有「有归档变更」
      // 才发 refresh RPC，避免盲轮询。
      let lastSeq = 0;
      const pollArchived = () => {
        try {
          fetch('/plugins/dsh-session-pruner/archived?since=' + lastSeq, { cache: 'no-store' })
            .then((res) => (res.ok ? res.json() : null))
            .then((data) => {
              if (!data || typeof data.seq !== 'number') return;
              // host 重启后 seq 归零：把 since 归零下一轮全量重拉，否则
              // 「本地 since 永远大于新 seq」会让主路径静默失效。
              if (data.seq < lastSeq) {
                lastSeq = 0;
                return;
              }
              lastSeq = data.seq;
              if (data.archived && data.archived.length > 0) {
                const affected = (data.archived || [])
                  .map((a) => a && a.parentSessionId)
                  .filter(Boolean);
                refresh(affected);
              }
            })
            .catch(() => { /* 路由不可用 → 定时兜底接管 */ });
        } catch (e) { /* fetch 不可用 → 定时兜底接管 */ }
      };
      window.setTimeout(pollArchived, 1000);
      window.setInterval(pollArchived, 3000);
    }

    exports.apply = apply;
    exports.name = 'dsh-session-pruner';
    exports.inject = [];
    return module.exports;
  },
});
