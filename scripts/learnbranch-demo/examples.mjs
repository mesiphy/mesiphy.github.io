// These are authored examples, never an AI or a call to an external service.
export const sampleId = 'demo-mental-math';
export const sampleNode = 'n6';
export const sampleLink = ['n4', 'n6', '纸上也要留住下一步'];

const math = {
  question: '我只写下 270，回来能接着算吗？',
  answer: '试着在心里算 **27 × 14**。\n\n先拆成 27 × 10 和 27 × 4。算出 270 时，脑子里还得留着两件事：刚算出的数，以及还没算的那一部分。\n\n这时有人叫你，回来后你可能还记得 270，却忘了它是哪一步的结果。\n\n可以做个小实验：一次只写下 270，另一次写下「270 + 27 × 4」。停一会儿，看哪一种更容易接着算。',
  points: [['算到哪里了', '270 只是第一项的结果，还要加上 27 × 4。'], ['留下未完的步骤', '把未算完的式子一起写下，回来就知道从哪里接着算。']],
};
const reading = {
  question: '换个例子，读书读到一半时，除了夹个书签，还可以留下什么？',
  answer: '读到一半，书签能告诉你翻到哪一页。旁边再留一句「作者为什么反对这个例子？」，就知道下次该接着想什么。\n\n可以在合书前试着写下：**我读到了哪里，还有哪一个问题没想明白？**',
  points: [['读书时也可以这样做', '书签标出读到哪一页，旁边的一句话留下还没想明白的问题。'], ['下次试一试', '合上书以前，留一个下次翻开时可以接着回答的问题。']],
};
const coding = {
  question: '如果在写代码时被打断，也能用这个办法吗？',
  answer: '试试在停下之前留一条具体的调试记录。\n\n> 已能复现空列表时的报错。下一步，检查第一条数据还没到时按钮能不能点。\n\n回来时看这句话，就知道该打开哪个页面、先验证什么。只写「修复按钮」还得再想一遍。',
  points: [['记录断点', '写下已经复现的现象和下一步要检验的条件。'], ['一个例子', '在列表为空时，检查按钮能否点击。']],
};
const experiment = {
  question: '怎么验证这样记更有用？',
  answer: '准备两道难度相近的题。第一道只写中间结果，第二道连还没算的步骤也写下来。\n\n两次都停十秒，回来时记下两件事：多久能继续、需不需要重算。换一组题，调换两种记法的顺序，再试一次。',
  points: [['比较两种记法', '让停顿时间相同，轮换只记结果和记下未完步骤两种做法。'], ['观察什么', '记录恢复所需时间，以及是否需要重算。']],
};
const meeting = {
  question: '开会时怎么给自己留个提示？',
  answer: '散会前，在结论下面补一行还没决定的事。\n\n例如「样品已经寄出，周四先确认哪一种包装在运输时容易变形」。再打开记录时，就能从这个问题接着讨论。',
  points: [['会议记录', '除了结论，也记下尚未解决的问题。'], ['下次讨论', '标出下一次碰面时要核对的具体证据。']],
};
const examples = [math, reading, coding, experiment, meeting];
export function nextQuestion(turns) {
  const asked = new Set(turns.map(turn => turn.question));
  return [coding, experiment, reading, meeting, math].find(item => !asked.has(item.question))?.question;
}
export function exampleFor(question) {
  const exact = examples.find(item => item.question === question);
  if (exact) return exact;
  if (/代码|程序|编程|调试|bug/i.test(question)) return coding;
  if (/读书|看书|书签|阅读|读到|合书/.test(question)) return reading;
  if (/会议|开会|工作交接|讨论/.test(question)) return meeting;
  if (/实验|验证|怎么试|效果|测量|比较|测试/.test(question)) return experiment;
  if (/270|27\s*[×*xX]|心算|算式|乘法|中间数/.test(question)) return math;
  if (/打断|走神|忘记|中断|下一步|记忆/.test(question)) return {
    answer: '可以把一次中断分成两部分来观察。先问「刚才做到了哪里」，再问「如果没人打断，我下一步会做什么」。\n\n试着给第二个问题写一句答案。隔几分钟回来，看看这一行能不能帮你接上。',
    points: [['停下之前', '给接下来的动作留一个具体提示。'], ['回来以后', '检查自己能否继续，还是得重头再做。']],
  };
  return {
    answer: '这条问题没有预设答案。你可以把它留在画布上，试着再拆出两个分支。\n\n- 能找一个身边的例子吗？\n- 有没有一次，结果恰好相反？\n\n也可以到「笔记」里先写下自己的判断。安装插件并配置模型后，就能对任意问题展开对话。',
    points: [['待探索', '找一个具体例子，写下自己目前的判断。'], ['继续追问', '换一个条件，看看结论还成立吗？']],
  };
}

export const samples = [
  {
    title: '心算为什么怕打断', parent: null, status: 'understood',
    question: '心算 27 × 14 的时候，有人一叫我，我就忘了算到哪儿。这是为什么？',
    answer: '算到一半，要暂时留住**刚算出的数**，还得记住**接下来要做什么**。注意力移开后，这两件事都有可能忘掉。\n\n可以分两路试试：想一想脑子里在忙什么，再看看纸笔能帮上什么忙。',
    note: '记得刚算出的数，和记得下一步要做什么，是两件事。\n\n## 拆开这道题\n\n27 × 14 = 27 × 10 + 27 × 4。\n\n## 留给自己的问题\n\n- 被打断时，我丢掉的究竟是什么？\n- 如果能写一行，写什么最有用？',
  },
  {
    title: '脑子里在忙什么', parent: 'n1', status: 'understood',
    question: '心算时，工作记忆要同时做哪几件事？',
    answer: '算出 270 以后，你得暂时记着这个数，腾出一部分注意力去算 27 × 4，最后再把它们加起来。\n\n这里既有暂时保存，也有对数字的加工。',
    note: '心算时，一面要记住刚得到的数，一面还要做下一步运算。',
  },
  {
    title: '怎样记住中间数', parent: 'n2', status: 'understood',
    question: '刚算出 270 的时候，为什么不能马上忘掉它？',
    answer: '因为最后一步还用得到它。算出 27 × 4 等于 108 后，要把 108 和前面的 270 加在一起。\n\n如果 270 已经写在纸上，就可以先专心算 108。',
    note: '算完 27 × 10，先把 270 留住。等第二项算完，再把两个结果相加。',
  },
  {
    title: '怎样记住下一步', parent: 'n2', status: 'uncertain',
    question: '数字还记得，怎么会不知道下一步该做什么？',
    answer: '单看 270，很难判断它是最后的答案，还是两项之和中的一项。\n\n在数字后面写一个加号，就留下了「还有一项」的提示。再写上 27 × 4，就连下一步的材料也齐了。',
    note: '我还记得 270，却想不起剩下的 4 要跟谁相乘。\n\n可以试一试只写一个加号，看看这个提示够不够。',
  },
  {
    title: '写在纸上有用吗', parent: 'n1', status: 'understood',
    question: '被打断之前，留一个什么样的记号比较好？',
    answer: '把注意力放在还没做的那一步。\n\n只记下一个数，你还得记得它从哪里来。如果写下未完成的式子，下一次读到它时就能接着运算。',
    note: '把没算完的式子留在纸上，回来就能从停下的地方接着算。',
  },
  {
    title: '只写 270 够吗', parent: 'n5', status: 'exploring',
    ...math, extra: reading,
    note: '## 270 是哪一步？\n\n**27 × 14 = 27 × 10 + 27 × 4**\n\n270 只是前一项的结果。有人叫我时，我忘掉的可能是后一项。\n\n## 写下还没做完的那一步\n\n我在纸上多写了半行，回来时一眼就知道该算什么。\n\n> 270 + 27 × 4\n\n回来以后，先算 27 × 4 = 108，再把它加到 270 上，得到 **378**。',
  },
  {
    title: '读书时也能用吗', parent: 'n5', status: 'exploring',
    ...reading, draft: '书签标出页数。一句没问完的问题，能不能也帮我接回思路？',
  },
];
