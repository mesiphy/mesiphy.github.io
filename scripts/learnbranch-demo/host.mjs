// In-browser counterpart of the plugin's host. Only the demo owns these
// records. No requests to DSH, no file-system handle, no model credentials.
import { defaults, summarizeTree } from 'learnbranch/shared/types';
import { deriveFallbackTitle } from 'learnbranch/shared/title';
import { noteFileName, publicationFields, sanitizeSegment } from 'learnbranch/shared/note';
import { preorder } from 'learnbranch/shared/tree';
import { settingsKey } from 'learnbranch/client/graph/board';
import { buildCanvas } from 'learnbranch/host/canvas-builder';
import { samples, sampleId, sampleLink, sampleNode, exampleFor } from './examples.mjs';

const storageKey = 'learnbranch.web-demo.v2';
const now = () => new Date().toISOString();
const makeId = () => 'demo-' + crypto.randomUUID();
const maxNodes = defaults.maxNodesPerTree;
const initialConfig = { ...defaults, vaultPath: '当前标签页 · 体验库', autoTitle: false, defaultAutoCanvas: false };

function treeRecord(id, title, description) {
  return {
    schemaVersion: 2, id, title, description, rootNodeId: '', nodes: {}, links: [],
    status: 'active', createdAt: now(), updatedAt: now(), cwd: '', vaultFolderName: sanitizeSegment(title, 'LearnBranch'),
  };
}
function turn(id, number, question, example) {
  return { number, question, complete: true, points: example.points,
    answers: [{ messageId: id + '-' + number, markdown: example.answer }] };
}

function addNode(tree, docs, id, input, example) {
  const question = input.initialPrompt.trim();
  const shortTitle = input.shortTitle || deriveFallbackTitle(question, input.excerpt);
  const parent = tree.nodes[input.parentNodeId];
  const createdAt = input.createdAt || now();
  const node = {
    treeId: tree.id, id, sessionId: id, parentId: parent?.id ?? null,
    initialPrompt: question, shortTitle, excerpt: input.excerpt,
    learningStatus: input.status || 'exploring', reviewStatus: 'exploring',
    questionType: parent ? input.questionType || 'deepening' : 'root',
    injectedParentNoteRev: parent?.confirmedNote?.revision, createdAt, updatedAt: createdAt, lastCompletedSeq: 1,
  };
  tree.nodes[id] = node;
  if (!parent) tree.rootNodeId = id;
  // Capture the branch point, so later turns in the parent don't rewrite history.
  const record = docs[id] = { turns: [turn(id, 1, question, example)] };
  if (parent) {
    const turns = docs[parent.id].turns;
    const source = turns.find(row => row.number === input.sourceTurn) || turns.at(-1);
    record.fork = { title: parent.shortTitle, question: source.question, excerpt: input.excerpt || source.answers[0].markdown };
  }
  updateStatus(node, record);
  return node;
}
function updateStatus(node, doc) {
  const changed = doc.draft !== undefined;
  node.reviewStatus = changed ? 'draft_ready' : !node.confirmedNote ? 'exploring' :
    node.confirmedNote.lastSyncedTurn < doc.turns.length ? 'outdated' : 'confirmed';
  const body = doc.draft ?? doc.confirmed ?? doc.turns.at(-1).answers[0].markdown;
  const line = body.split('\n').find(s => s.trim() && !s.startsWith('#')) || body;
  const plain = line.replace(/[*_>\x60#]/g, '').trim();
  node.preview = (plain.match(/^.{8,}?。/u)?.[0] || plain).slice(0, 180);
  node.lastCompletedSeq = doc.turns.length;
  node.updatedAt = now();
}
function saveDraft(node, doc, text) {
  if (text === (doc.confirmed ?? '')) delete doc.draft;
  else doc.draft = text;
  updateStatus(node, doc);
}
function suggested(tree, node) {
  const rank = String(Object.keys(tree.nodes).indexOf(node.id) + 1).padStart(2, '0');
  return node.confirmedNote?.fileName ?? noteFileName(rank + '-' + node.shortTitle);
}
function confirm(tree, node, doc, input) {
  if (!input.markdown.trim()) throw Error('请先写一点内容。');
  const fileName = input.fileName ? noteFileName(input.fileName) : suggested(tree, node);
  if (Object.values(tree.nodes).some(n => n !== node && n.confirmedNote?.fileName === fileName)) {
    throw Error('体验库里已有这个文件名，请在「笔记设置」中换一个名称。');
  }
  const prior = node.confirmedNote;
  const learningStatus = input.learningStatus || node.learningStatus;
  const fields = publicationFields(tree, { ...node, learningStatus });
  if (prior?.fileName === fileName && input.markdown === doc.confirmed &&
      JSON.stringify(fields) === JSON.stringify(doc.publishedFields)) return true;
  node.learningStatus = learningStatus;
  node.confirmedNote = {
    revision: (prior?.revision ?? 0) + 1, fileName, confirmedAt: now(),
    lastSyncedTurn: prior ? Math.max(prior.lastSyncedTurn, Math.min(doc.turns.length, input.reviewedThrough ?? 0)) : doc.turns.length,
  };
  doc.confirmed = input.markdown;
  doc.publishedFields = fields;
  delete doc.draft;
  updateStatus(node, doc);
  return false;
}

function initialData() {
  const tree = treeRecord(sampleId, samples[0].title, '从一道心算题到一枚书签');
  const docs = {};
  samples.forEach((example, i) => {
    const id = 'n' + (i + 1);
    const node = addNode(tree, docs, id, {
      parentNodeId: example.parent, status: example.status, initialPrompt: example.question,
      shortTitle: example.title, createdAt: new Date(1750000000000 + i * 1000).toISOString(),
    }, example);
    const doc = docs[id];
    if (example.note) confirm(tree, node, doc, { markdown: example.note });
    if (id === sampleNode || id === 'n1') node.confirmedNote.revision = 2;
    if (example.extra) doc.turns.push(turn(id, 2, example.extra.question, example.extra));
    if (example.draft) doc.draft = example.draft;
    updateStatus(node, doc);
  });
  tree.links.push([...sampleLink]);
  return { trees: [tree], docs, config: { ...initialConfig }, selection: { treeId: sampleId, nodeId: sampleNode } };
}

function propose(node, doc, options) {
  const since = options.mode === 'incremental' ? node.confirmedNote?.lastSyncedTurn : 0;
  const turns = doc.turns.filter(x => x.number > since &&
    (!options.messageId || x.answers[0].messageId === options.messageId));
  if (!turns.length) throw Error('没有待提炼的新回答。');
  if (options.mode === 'latest') return { markdown: turns.at(-1).answers[0].markdown };
  const sections = new Set();
  for (const row of turns) {
    const points = row.points || [[deriveFallbackTitle(row.question), row.answers[0].markdown.split('\n')[0].replaceAll('**', '')]];
    for (const [heading, text] of points) sections.add('## ' + heading + '\n\n' + text);
  }
  return { markdown: [...sections].join('\n\n'), through: doc.turns.length };
}

function makePlan(tree, docs, include) {
  const rows = preorder(tree).map(row => row.node).filter(n => include || n.confirmedNote);
  if (!rows.length) throw Error('当前还没有定稿。可勾选「纳入未审校节点」再试。');
  const body = n => docs[n.id].confirmed ?? docs[n.id].draft ?? docs[n.id].turns.at(-1).answers[0].markdown;
  const links = tree.links.filter(([a, b]) => rows.some(n => n.id === a) && rows.some(n => n.id === b));
  const first = rows.find(n => n.learningStatus === 'uncertain') || rows[0];
  return {
    summary: '「' + tree.title + '」选取了 ' + rows.length + ' 个问题。先回想「' + first.shortTitle + '」，再对照原来的回答。',
    reviewOrder: [first, ...rows.filter(n => n !== first)].map(n => ({
      nodeId: n.id, reason: n.learningStatus === 'uncertain' ? '先核对这里的疑问' : n.initialPrompt,
    })),
    keyInsights: [
      ...links.map(([a, b, note]) => ({ title: tree.nodes[a].shortTitle + ' ↔ ' + tree.nodes[b].shortTitle,
        detail: note || '比较这两条分支的想法。', sourceNodeIds: [a, b] })),
      ...rows.slice(0, 3).map(n => ({ title: n.shortTitle, detail: body(n).slice(0, 120), sourceNodeIds: [n.id] })),
    ],
    openQuestions: [{
      question: '换一个场景，「' + first.shortTitle + '」还适用吗？', suggestedTitle: '换一个场景试试',
      questionType: 'application', relatedNodeIds: [first.id],
    }],
  };
}

// A browser cannot write to an Obsidian folder. Download text cards instead
// of references to files that would not exist in the visitor's Vault.
export function exportFile(name, content) {
  const url = URL.createObjectURL(new Blob([content], { type: 'text/plain;charset=utf-8' }));
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = name;
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
export function noteExport(node, body) {
  return '# ' + node.shortTitle + '\n\n' + body + '\n';
}
function downloadCanvas(tree, docs) {
  const available = new Set(Object.values(tree.nodes).filter(n => n.confirmedNote).map(n => n.id));
  if (!available.size) throw Error('请先确认一篇笔记，再下载 Canvas。');
  const canvas = buildCanvas(tree, available);
  canvas.nodes = canvas.nodes.map(({ file, ...card }) => ({
    ...card, type: 'text', text: noteExport(tree.nodes[card.id], docs[card.id].confirmed),
  }));
  const name = tree.vaultFolderName + '.canvas';
  exportFile(name, JSON.stringify(canvas, null, 2));
  return name;
}
function downloadBranch(tree, docs, input) {
  const rows = preorder(tree, input.nodeId).filter(({ node }) => node.confirmedNote);
  if (!rows.length) throw Error('这个分支还没有已确认的笔记。');
  const body = rows.map(({ node, depth }) =>
    '#'.repeat(Math.min(6, depth + 1)) + ' ' + node.shortTitle + '\n\n' + docs[node.id].confirmed);
  const name = noteFileName(input.fileName || tree.nodes[input.nodeId].shortTitle + '-branch');
  exportFile(name, body.join('\n\n') + '\n');
  return name;
}

export function openHost(onStorageError) {
  let data;
  let disposed = false;
  function persist() {
    if (disposed) return;
    try { sessionStorage.setItem(storageKey, JSON.stringify(data)); }
    catch { onStorageError(); }
  }
  try {
    const cached = JSON.parse(sessionStorage.getItem(storageKey));
    if (cached?.trees?.length && cached.docs && cached.config) data = cached;
  } catch { onStorageError(); }
  if (!data) {
    data = initialData();
    try {
      sessionStorage.setItem(settingsKey(sampleId), JSON.stringify({
        vertical: false, folded: [], down: {}, across: window.innerHeight < 785 ? {} : {
          n3: { x: 0, y: -18 }, n4: { x: 0, y: -28 }, n6: { x: 0, y: 28 }, n7: { x: 0, y: 19 },
        },
      }));
    } catch { onStorageError(); }
    persist();
  }
  const { trees, docs, config } = data;
  function dispatch(method, args) {
    if (method === 'config/get') return config;
    if (method === 'config/update') {
      config.themeMode = args.themeMode || config.themeMode;
      persist();
      return config;
    }
    if (method === 'health/ping') return { version: '0.1.0', config };
    if (method === 'tree/list') return { trees: trees.filter(t => args.includeArchived || t.status !== 'archived').map(summarizeTree) };
    if (method === 'note/readMessage') {
      const result = docs[args.sessionId]?.turns.flatMap(t => t.answers).find(a => a.messageId === args.messageId);
      if (!result) throw Error('未找到该条回答。');
      return result;
    }
    if (method === 'tree/create') {
      if (trees.length >= 10) throw Error('本页最多可体验 10 棵学习树。');
      const title = args.title || deriveFallbackTitle(args.initialPrompt);
      const tree = treeRecord(makeId(), title, args.description);
      const rootNode = addNode(tree, docs, makeId(), { ...args, shortTitle: title }, exampleFor(args.initialPrompt));
      trees.unshift(tree);
      persist();
      return { tree, rootNode };
    }
    const tree = trees.find(t => t.id === args.treeId);
    if (!tree) throw Error('请先选择一棵学习树。');
    const node = tree.nodes[args.nodeId || args.parentNodeId];
    const doc = node && docs[node.id];
    function changed(extra = {}) {
      tree.updatedAt = now();
      persist();
      return { tree, node, ...extra };
    }
    switch (method) {
      case 'tree/get': return { tree };
      case 'tree/studyPlan': return { plan: tree.plan || null };
      case 'tree/archive':
        tree.status = args.archived ? 'archived' : 'active';
        return changed();
      case 'tree/setLink': {
        const other = tree.nodes[args.otherId];
        if (!node || !other || other === node || other.parentId === node.id || node.parentId === other.id) {
          throw Error('请选择另一条分支上的节点。');
        }
        const keep = tree.links.filter(([a, b]) => !(a === node.id && b === other.id || a === other.id && b === node.id));
        if (args.linked) {
          const note = args.note?.trim();
          if (note?.length > 300) throw Error('请将关联备注缩短到 300 字以内。');
          keep.push(note ? [node.id, other.id, note] : [node.id, other.id]);
        }
        tree.links = keep;
        return changed();
      }
      case 'branch/create': {
        if (Object.keys(tree.nodes).length >= maxNodes) throw Error('这棵树已达到 50 个节点，可以另建一棵。');
        if (!node) throw Error('找不到要追问的节点。');
        const added = addNode(tree, docs, makeId(), args, exampleFor(args.initialPrompt));
        return changed({ node: added });
      }
      case 'branch/updateMeta':
        if (args.shortTitle) node.shortTitle = args.shortTitle.trim();
        if (args.learningStatus) node.learningStatus = args.learningStatus;
        if (args.questionType) node.questionType = args.questionType;
        node.updatedAt = now();
        return changed();
      case 'branch/deleteSubtree': {
        if (!node?.parentId) throw Error('请保留根问题。');
        const ids = preorder(tree, node.id).map(r => r.node.id);
        for (const id of ids) { delete tree.nodes[id]; delete docs[id]; }
        tree.links = tree.links.filter(([a, b]) => tree.nodes[a] && tree.nodes[b]);
        delete tree.plan;
        delete tree.latestSummaryFile;
        return changed({ deletedNodeIds: ids, trashPath: '已从体验树中删除该分支' });
      }
      case 'demo/ask': {
        if (tree.status === 'archived') throw Error('请先恢复学习树。');
        const question = args.question.trim();
        if (!question) throw Error('请输入问题。');
        doc.turns.push(turn(node.id, doc.turns.length + 1, question, exampleFor(question)));
        updateStatus(node, doc);
        return changed();
      }
      case 'note/sources': return { turns: doc.turns, completed: doc.turns.length };
      case 'note/readAnswer': return doc.turns.at(-1).answers[0];
      case 'note/getDraft': return {
        markdown: doc.draft ?? doc.confirmed ?? null, confirmedMarkdown: doc.confirmed ?? null,
        suggestedFileName: suggested(tree, node), publishedFields: doc.publishedFields,
        source: doc.draft !== undefined ? 'draft' : node.confirmedNote ? 'confirmed' : 'none',
        externalModified: false, confirmedNote: node.confirmedNote,
      };
      case 'note/saveDraft':
        saveDraft(node, doc, args.markdown);
        return changed({ markdown: args.markdown });
      case 'note/extractDraft': return propose(node, doc, args);
      case 'note/markReviewed':
        if (args.revision !== node.confirmedNote.revision) throw Error('请先核对当前版本。');
        node.confirmedNote.lastSyncedTurn = Math.min(args.through, doc.turns.length);
        updateStatus(node, doc);
        return changed();
      case 'note/confirm': {
        const unchanged = confirm(tree, node, doc, args);
        return changed({ unchanged, fileName: node.confirmedNote.fileName });
      }
      case 'export/canvas':
        return { tree, relativePath: '已下载 ' + downloadCanvas(tree, docs) };
      case 'export/subtree':
        return { relativePath: '已下载 ' + downloadBranch(tree, docs, args) };
      case 'export/organize':
        tree.plan = makePlan(tree, docs, args.includeUnconfirmed);
        tree.latestSummaryFile = 'summary-' + Date.now();
        return changed({ draft: tree.plan, relativePath: '按当前笔记整理 · 网页示例' });
      default: throw Error('这项操作需要在 DSH 插件中使用。');
    }
  }
  return {
    data,
    async call(method, args = {}, signal) {
      signal?.throwIfAborted();
      if (disposed) throw Error('演示已重置。');
      // Treat RPC values as snapshots. A UI edit must never mutate the backing record.
      return structuredClone(dispatch(method, args));
    },
    snapshot(store) {
      if (disposed) return;
      const { tree, nodeId, fullMap, mode, outline } = store.snapshot();
      if (tree && nodeId) data.selection = { treeId: tree.id, nodeId, fullMap, mode, outline };
      for (const saved of trees) for (const node of Object.values(saved.nodes)) {
        const draft = store.review(node).snapshot();
        if (draft?.dirty) saveDraft(node, docs[node.id], draft.markdown);
      }
      persist();
    },
    reset() {
      disposed = true;
      try {
        sessionStorage.removeItem(storageKey);
        for (const tree of trees) sessionStorage.removeItem(settingsKey(tree.id));
      } catch { onStorageError(); }
    },
  };
}
