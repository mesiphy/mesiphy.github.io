import './csp.mjs';
import { useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import {
  ArrowUp, BookOpen, ChevronLeft, ChevronRight, Compass, Download, FilePenLine,
  GitBranch, GitBranchPlus, Link2, NotebookPen, RotateCcw, Route, Sparkles,
} from 'lucide-react';
import { LearnBranchPanel } from 'learnbranch/client/components/LearnBranchPanel';
import { ModalHost } from 'learnbranch/client/components/ModalHost';
import { Dialog, ModalForm, field } from 'learnbranch/client/components/ModalForm';
import { QuestionTypeField } from 'learnbranch/client/components/CreateBranchModal';
import { MarkdownBody } from 'learnbranch/client/components/NoteBody';
import { TreeStore, useView } from 'learnbranch/client/store';
import { zh } from 'learnbranch/client/locales';
import { preorder } from 'learnbranch/shared/tree';
import { branchTypes } from 'learnbranch/shared/types';
import { noteFileName } from 'learnbranch/shared/note';
import { nextQuestion, samples, sampleNode, sampleId } from './examples.mjs';
import { openHost, exportFile, noteExport } from './host.mjs';

const labels = {
  ...zh, vault: '查看体验库', settings: '体验版信息', test: '查看当前配置',
  connected: '本地演示', ready: '无需登录，不调用在线模型', offline: '内容仅在本标签页暂存',
  online: '内容仅在本标签页暂存', latest: '取最新回答', autoName: '（可选）',
  deleteWarning: '这会移除体验库中这个节点和下属分支的对话、笔记与关联。',
  canvas: '下载 Canvas', exportBranch: '导出整支 Markdown', startOrganize: '生成示例整理',
  organize: '会话整理（演示）', exportHint: '下载这个分支中所有已确认的笔记。', published: '已存入体验库',
  save: '保存草稿', saved: '草稿已暂存', autoSaved: '草稿已暂存', noChanges: '体验库里已有这个版本',
};
const t = (key, args = {}) => (labels[key] || key).replace(/\{(\w+)\}/g, (_, token) => args[token] ?? '');
let storageFailed = false;
function warnStorage() {
  storageFailed = true;
  document.getElementById('storage-warning')?.removeAttribute('hidden');
}
const host = openHost(warnStorage);
const store = new TreeStore(host.call);
const { docs, trees, selection, config } = host.data;
const initialScene = location.hash.slice(1);
const fromCase = ['canvas', 'branch', 'notes', 'update'].includes(initialScene);
const sample = trees.find(t => t.id === sampleId);
const selectedTree = (fromCase && sample?.nodes[sampleNode] && sample.status !== 'archived' && sample)
  || trees.find(t => t.id === selection.treeId) || trees[0];
const selectedNode = initialScene === 'canvas' && selectedTree.nodes.n4 ? 'n4' :
  fromCase && selectedTree.nodes[sampleNode] ? sampleNode :
  selectedTree.nodes[selection.nodeId] ? selection.nodeId : selectedTree.rootNodeId;
const toNotes = initialScene === 'notes' || initialScene === 'update';
store.set({
  tree: structuredClone(selectedTree), treeId: selectedTree.id, nodeId: selectedNode,
  fullMap: fromCase ? !toNotes : selection.fullMap ?? true,
  mode: fromCase ? toNotes ? 'review' : 'explore' : selection.mode || 'explore',
  outline: fromCase ? false : selection.outline || false, archived: selectedTree.status === 'archived',
});
store.setTheme({ mode: config.themeMode });

const access = {
  currentCwd: () => '',
  retain({ sessionId }) {
    const control = new AbortController();
    return { signal: control.signal, close: () => control.abort(), reference: { sessionId, ready: Promise.resolve() } };
  },
};
const props = { store, t, config: {}, access };
const SessionProvider = ({ children }) => children;
const close = () => store.set({ modal: undefined });
const show = (kind, extra) => store.set({ modal: { kind, ...extra } });
const clip = (node, row, selected) => store.clip(selected
  ? { sessionId: node.sessionId, excerpt: selected }
  : { sessionId: node.sessionId, messageId: row.answers[0].messageId });

function Answer({ node, row, locked }) {
  const body = useRef(null);
  const [selection, select] = useState('');
  useEffect(() => {
    const update = () => {
      const range = window.getSelection();
      select(range && !range.isCollapsed && body.current?.contains(range.anchorNode) && body.current.contains(range.focusNode)
        ? range.toString().trim() : '');
    };
    document.addEventListener('selectionchange', update);
    return () => document.removeEventListener('selectionchange', update);
  }, []);
  return <div className="demo-turn">
    <div className="demo-question">{row.question}</div>
    <div className="demo-byline"><Sparkles size={13} aria-hidden/>示例回答</div>
    <div className="demo-answer" ref={body}><MarkdownBody value={row.answers[0].markdown}/></div>
    {!locked && <div className="demo-turn-actions" onPointerDown={e => { if (selection) e.preventDefault(); }}>
      <button type="button" className="lb-btn" onClick={() => {
        show('branch', { treeId: node.treeId, parentNodeId: node.id, fromMap: store.snapshot().fullMap,
          excerpt: selection || undefined, sourceTurn: row.number });
        window.getSelection()?.removeAllRanges();
      }}><GitBranchPlus size={15}/>{selection ? '选区建分支' : '从这里追问'}</button>
      <button type="button" className="lb-btn" onClick={() => {
        clip(node, row, selection);
        window.getSelection()?.removeAllRanges();
      }}><NotebookPen size={15}/>{selection ? '选区记入笔记' : '记入笔记'}</button>
    </div>}
  </div>;
}

const pendingText = new Map();
function Chat() {
  const { tree, nodeId } = useView(store);
  const node = tree.nodes[nodeId];
  const { turns, fork } = docs[nodeId];
  const [input, setInput] = useState(pendingText.get(nodeId) || '');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');
  const textarea = useRef(null);
  const scroll = useRef(null);
  const locked = tree.status === 'archived';
  const suggestion = nextQuestion(turns);
  function write(text) {
    setInput(text);
    if (text) pendingText.set(nodeId, text);
    else pendingText.delete(nodeId);
  }
  useEffect(() => {
    const box = scroll.current;
    const latest = box.querySelector('.demo-turn:last-child');
    const offset = latest.getBoundingClientRect().top - box.getBoundingClientRect().top + box.scrollTop;
    box.scrollTop = Math.min(box.scrollHeight - box.clientHeight, Math.max(0, offset - 8));
  }, [turns.length, nodeId]);
  async function send(e) {
    e.preventDefault();
    if (sending || !input.trim()) return;
    setSending(true);
    setError('');
    try {
      await store.writeNote(() => host.call('demo/ask', { treeId: tree.id, nodeId, question: input }));
      write('');
      textarea.current?.focus();
    } catch (err) { setError(err.message); }
    finally { setSending(false); }
  }
  return <section className="demo-chat" aria-label="当前分支对话">
    <div className="demo-transcript" ref={scroll}>
      <div className="demo-measure">
        {fork && <details className="demo-inherited">
          <summary>分支来源 · {fork.title}</summary>
          <p>{fork.question}</p><MarkdownBody value={fork.excerpt}/>
        </details>}
        {turns.map(row => <Answer key={row.number} row={row} node={node} locked={locked}/>)}
      </div>
    </div>
    {locked ? <p className="demo-archived">这棵树已归档，可在学习树列表中恢复。</p> :
      <form className="demo-compose" onSubmit={send}>
        {error && <p role="alert">{error}</p>}
        {suggestion && !input && <button type="button" className="demo-suggestion" onClick={() => {
          write(suggestion);
          textarea.current?.focus();
        }}><span>试着问</span>{suggestion}</button>}
        <div className="demo-input">
          <textarea rows="2" ref={textarea} aria-label="继续追问" value={input} maxLength={2000}
            placeholder="接着问，或从回答中开一条分支…" onChange={e => write(e.target.value)}
            onKeyDown={e => {
              if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                e.currentTarget.form.requestSubmit();
              }
            }}/>
          <div><span>本地示例 · 不调用模型</span>
            <button type="submit" disabled={!input.trim() || sending} aria-label="发送消息" title="发送消息"><ArrowUp size={19}/></button>
          </div>
        </div>
      </form>}
  </section>;
}
const renderSlot = () => <Chat/>;

function NewQuestion({ modal }) {
  const newTree = modal.kind === 'tree';
  const parent = store.snapshot().tree?.nodes[modal.parentNodeId];
  const defaults = modal.defaults || {};
  const [kind, chooseKind] = useState(defaults.questionType || '');
  const choices = ['如果在写代码时被打断，也能用这个办法吗？', '怎么验证这样记更有用？', '读书时该在书签上写什么？'];
  const previous = parent && docs[parent.id].turns.map(row => row.question);
  const pick = choices.find(q => !previous?.includes(q)) || '开会时怎么给自己留个提示？';
  return <ModalForm {...props} promptFirst heading={t(newTree ? 'newTree' : 'boardBranch')}
    introduction={parent && <div className="lb-origin"><GitBranch size={16}/>{t('branchOrigin')} · <strong>{parent.shortTitle}</strong></div>}
    promptLabel={newTree ? '第一个问题' : t('branchQuestion')} initialPrompt={defaults.initialPrompt}
    submit={async fields => {
      const initialPrompt = field(fields, 'initialPrompt');
      if (!initialPrompt) throw Error(t('required'));
      const name = field(fields, 'title');
      if (newTree) await store.createTree({ initialPrompt, title: name || undefined, description: field(fields, 'description') });
      else await store.createBranch({
        treeId: modal.treeId, parentNodeId: parent.id, initialPrompt, shortTitle: name || undefined,
        questionType: field(fields, 'questionType') || undefined, excerpt: field(fields, 'excerpt'),
        sourceTurn: modal.sourceTurn,
      }, modal.fromMap);
    }}>
    <button type="button" className="demo-suggestion" onClick={e => {
      const box = e.currentTarget.form.elements.namedItem('initialPrompt');
      box.value = pick;
      box.focus();
    }}><span>试着问</span>{pick}</button>
    {modal.fromMap && <div className="lb-question-types" role="group" aria-label={t('question')}>
      <input type="hidden" name="questionType" value={kind}/>
      {['', ...branchTypes.options].map(k => <button key={k} className="lb-btn" type="button"
        aria-pressed={kind === k} onClick={() => chooseKind(k)}>{t(k || 'autoType')}</button>)}
    </div>}
    <details className="lb-more" open={!!modal.excerpt || !!defaults.shortTitle}>
      <summary>{t('more')}</summary>
      <label>{t(newTree ? 'treeTitle' : 'shortTitle')}（可选）<input name="title" defaultValue={defaults.shortTitle} maxLength={60}/></label>
      {newTree ? <label>{t('description')}<input name="description"/></label> : <>
        {!modal.fromMap && <QuestionTypeField t={t} defaults={defaults}/>}
        <label>{t('excerpt')}<textarea rows="2" name="excerpt" defaultValue={modal.excerpt}/></label>
      </>}
    </details>
    <small className="demo-sub">网页体验使用预设回答。自拟的问题也会保留在学习树中。</small>
  </ModalForm>;
}

function Library({ tree }) {
  const entries = tree ? preorder(tree).map(r => r.node).filter(n =>
    docs[n.id].confirmed || docs[n.id].draft || store.review(n).snapshot().dirty) : [];
  return <Dialog {...props} pending={false} heading="体验库">
    <p className="demo-sub">{tree?.title} · 笔记只在当前标签页中暂存。可下载 Markdown 留在本机。</p>
    {!entries.length && <p>这棵树还没有笔记。先点开卡片，试试「记入笔记」。</p>}
    <div className="demo-library">
      {entries.map(n => {
        const state = store.review(n).snapshot();
        const draft = state.dirty ? state.markdown : docs[n.id].draft;
        const filename = n.confirmedNote?.fileName || noteFileName(n.shortTitle);
        return <div key={n.id}>
          <button className="lb-btn" onClick={() => {
            store.set({ nodeId: n.id, modal: undefined, fullMap: false, mode: 'review' });
          }}>{n.shortTitle}<small>{[n.confirmedNote && 'v' + n.confirmedNote.revision, draft !== undefined && '草稿'].filter(Boolean).join(' · ')}</small></button>
          {draft !== undefined && <button className="lb-btn" onClick={() => exportFile(noteFileName(n.shortTitle + '-草稿'), draft)}
            aria-label={'下载草稿 · ' + n.shortTitle}><Download size={14}/>草稿</button>}
          {n.confirmedNote && <button className="lb-btn" onClick={() => exportFile(filename, noteExport(n, docs[n.id].confirmed))}
            aria-label={'下载定稿 · ' + n.shortTitle}><Download size={14}/>定稿</button>}
        </div>;
      })}
    </div>
    <footer><button className="lb-btn" onClick={close}>关闭</button></footer>
  </Dialog>;
}

function Guide({ tree, nodeId }) {
  const node = tree?.nodes[nodeId];
  function choose({ tab, id = nodeId }) {
    store.set({ modal: undefined, nodeId: id, mode: tab === 'notes' ? 'review' : 'explore',
      outline: false, fullMap: tab !== 'notes', notice: undefined });
    requestAnimationFrame(() => {
      if (tab === 'review') document.querySelector('.lb-board-right .lb-outline-action')?.click();
      if (tab === 'links') {
        const item = document.querySelector('.lb-tile[aria-pressed="true"]');
        if (!document.querySelector('.lb-inspector')) item?.click();
        requestAnimationFrame(() => document.querySelector('.lb-detail-tabs button:last-child')?.click());
      }
    });
  }
  const newContent = tree && Object.values(tree.nodes).find(n => n.confirmedNote && docs[n.id].turns.length > n.confirmedNote.lastSyncedTurn);
  return <Dialog {...props} pending={false} heading="从哪里开始？">
    <p className="demo-sub">点选问题卡片，或从下面挑一件事试试。网页使用本地示例，不调用模型，不读写你的文件。</p>
    <div className="demo-guide">
      {node && <>
        {tree.status !== 'archived' && <button onClick={() => store.branch(nodeId)}>
          <GitBranchPlus/><span>从「{node.shortTitle}」追问<small>写一个问题，或用建议问题新建分支。</small></span><ChevronRight/>
        </button>}
        <button onClick={() => choose({tab: 'links'})}>
          <Link2/><span>把两个问题连起来<small>在「关联」中选择另一张卡片，还能填一句理由。</small></span><ChevronRight/>
        </button>
        <button onClick={() => choose({tab: 'notes', id: newContent?.id || nodeId})}>
          <FilePenLine/><span>{newContent ? '给笔记补一个例子' : '对照原话写笔记'}
          <small>{newContent ? '点「增量更新」，选择要合并的段落。' : '选中原文，引用一句，再改写成自己的话。'}</small></span><ChevronRight/>
        </button>
        <button onClick={() => choose({tab: 'review'})}>
          <Route/><span>沿着分支复习<small>先想想怎么回答，再点「查看结论」。</small></span><ChevronRight/>
        </button>
      </>}
      {!node && <button onClick={() => show('tree')}><GitBranchPlus/>建一棵学习树</button>}
    </div>
    <footer><a href="./LICENSES.txt" target="_blank" rel="noopener">开源许可</a>
      <button className="lb-btn" onClick={close}>关闭</button>
    </footer>
  </Dialog>;
}
function Reset() {
  return <Dialog {...props} pending={false} heading="重置网页体验？">
    <p>本标签页里的分支、关联和笔记会恢复为最初的心算示例。需要保留的笔记，请先从体验库下载。</p>
    <footer>
      <button className="lb-btn" onClick={close}>取消</button>
      <button className="lb-btn lb-danger" onClick={() => {
        host.reset();
        history.replaceState(null, '', location.pathname);
        location.reload();
      }}>确认重置</button>
    </footer>
  </Dialog>;
}
function Overlays() {
  const { tree, nodeId, modal } = useView(store);
  switch (modal?.kind) {
    case 'tree':
    case 'branch': return <NewQuestion modal={modal}/>;
    case 'vault': return <Library tree={tree}/>;
    case 'guide': return <Guide tree={tree} nodeId={nodeId}/>;
    case 'reset': return <Reset/>;
    default: return <ModalHost {...props}/>;
  }
}

function Demo() {
  const { tree, nodeId, notice, fullMap, outline } = useView(store);
  const entered = useRef(false);
  useEffect(() => {
    // Show the entire starter tree before the visitor starts panning.
    if (!fullMap || outline || tree?.id !== sampleId) return;
    let frame;
    function fit() {
      const field = document.querySelector('.lb-field');
      if (!field?.clientWidth || document.querySelector('.lb-inspector')) return;
      const box = field.getBoundingClientRect();
      const tiles = field.querySelectorAll('.lb-tile');
      if (tiles.length !== samples.length) return;
      for (const tile of tiles) {
        const rect = tile.getBoundingClientRect();
        if (rect.left < box.left || rect.right > box.right || rect.top < box.top || rect.bottom > box.bottom) {
          document.querySelector('.lb-scale button[aria-label="' + t('fit') + '"]')?.click();
          break;
        }
      }
    }
    function sizeChanged() {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => { frame = requestAnimationFrame(fit); });
    }
    sizeChanged();
    window.addEventListener('resize', sizeChanged);
    return () => { cancelAnimationFrame(frame); window.removeEventListener('resize', sizeChanged); };
  }, [fullMap, outline, tree?.id]);
  useEffect(() => {
    if (entered.current || !tree) return;
    entered.current = true;
    const node = tree.nodes[nodeId];
    if (initialScene === 'branch') document.querySelector('.lb-tile[aria-pressed="true"]')?.click();
    if (initialScene === 'update' && node.confirmedNote && node.confirmedNote.lastSyncedTurn < docs[nodeId].turns.length) {
      const draft = store.review(node);
      const ready = () => draft.snapshot().loaded && !draft.snapshot().busy;
      async function preview() {
        await draft.extract('incremental');
        const proposal = draft.snapshot().proposal;
        if (node.id === sampleNode && proposal?.parts.length === 2 && docs[node.id].turns.length === 2) {
          draft.set({ proposal: { ...proposal, skipped: new Set([1]) } });
        }
        requestAnimationFrame(() => {
          if (store.snapshot().nodeId === node.id) document.querySelector('.lb-note-sources .lb-note-subhead button[aria-pressed=false]')?.click();
        });
      }
      if (ready()) void preview();
      else {
        const stop = draft.subscribe(() => {
          if (ready()) { stop(); void preview(); }
          else if (draft.snapshot().error) stop();
        });
        return stop;
      }
    }
  }, [tree, nodeId]);
  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => store.set({ notice: undefined }), 4000);
    return () => clearTimeout(timer);
  }, [notice]);
  return <>
    <header className="demo-bar">
      <a href="/projects/learnbranch/" aria-label="返回 LearnBranch 介绍"><ChevronLeft/>返回作品</a>
      <span className="demo-label">网页体验</span>
      <span className="demo-info">示例回答 · 仅在本标签页暂存</span>
      <nav aria-label="体验工具">
        <button aria-label="体验指南" title="体验指南" onClick={() => show('guide')}><Compass/><span>体验指南</span></button>
        <button aria-label="体验库" title="体验库 · 下载笔记" onClick={() => show('vault')}><BookOpen/><span>体验库</span></button>
        <button aria-label="重置示例" title="重置示例" onClick={() => show('reset')}><RotateCcw/><span>重置示例</span></button>
      </nav>
    </header>
    <p id="storage-warning" role="status" hidden={!storageFailed}>浏览器无法暂存，刷新前请下载需要的笔记。</p>
    <main className="demo-panel">
      <LearnBranchPanel {...props} SessionProvider={SessionProvider} renderSlot={renderSlot}/>
    </main>
    <Overlays/>
  </>;
}

function save() { host.snapshot(store); }
window.addEventListener('pagehide', save);
document.addEventListener('visibilitychange', () => { if (document.hidden) save(); });
createRoot(document.getElementById('demo')).render(<Demo/>);
