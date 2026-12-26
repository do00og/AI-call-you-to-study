/**
 * DeepSeek Tool-Calling Harness（OpenAI 兼容接口）
 * - 支持直接连接 DeepSeek API (https://api.deepseek.com/v1/chat/completions)
 * - 自动执行多轮 Function Calling：查询专注状态、审理待放行网站、开启专注、查看足迹、控制大肥鱼动作与气泡
 */

const TOOLS_SPEC = [
  {
    type: 'function',
    function: {
      name: 'get_focus_status',
      description: '查询当前大肥鱼专注守护状态、今日专注统计、实时窗口/听歌/手机状态与待审队列摘要',
      parameters: { type: 'object', properties: {}, additionalProperties: false }
    }
  },
  {
    type: 'function',
    function: {
      name: 'start_focus',
      description: '开启一轮学习或工作专注模式',
      parameters: {
        type: 'object',
        properties: {
          subject: { type: 'string', description: '专注科目或任务名' },
          duration_minutes: { type: 'number', description: '时长（分钟），默认 50' },
          goal_note: { type: 'string', description: '本轮小目标' }
        },
        required: ['subject']
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'get_pending_reviews',
      description: '查看当前待大肥鱼审理的网页或 B 站灰区放行请求列表',
      parameters: { type: 'object', properties: {}, additionalProperties: false }
    }
  },
  {
    type: 'function',
    function: {
      name: 'review_pending_request',
      description: '批准或驳回一条待审网站/B站请求',
      parameters: {
        type: 'object',
        properties: {
          review_id: { type: 'string', description: '待审 ID' },
          decision: { type: 'string', enum: ['approve', 'reject'] },
          allow_minutes: { type: 'number', description: '批准限时放行分钟数（15~60）' },
          note: { type: 'string', description: '简短批复寄语' }
        },
        required: ['review_id', 'decision']
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'pet_act',
      description: '让桌面大肥鱼做表情或动作（如 happy, wink, love, dance, jump, determined, thinking, surprised, worried, wave）',
      parameters: {
        type: 'object',
        properties: {
          actions: { type: 'array', items: { type: 'string' } }
        },
        required: ['actions']
      }
    }
  }
];

export async function runDeepSeekHarness({
  config,
  userMessage,
  chatMemory = [],
  liveContext = '',
  toolExecutors = {}
}) {
  const apiKey = config?.deepseek?.apiKey || process.env.DEEPSEEK_API_KEY || '';
  const baseUrl = (config?.deepseek?.baseUrl || process.env.DEEPSEEK_BASE_URL || 'https://api.deepseek.com/v1').replace(/\/+$/, '');
  const model = config?.deepseek?.model || process.env.DEEPSEEK_MODEL || 'deepseek-chat';

  if (!apiKey) {
    return {
      ok: false,
      error: 'missing_deepseek_api_key',
      reply: '大肥鱼还没拿到 DeepSeek API Key 呢！在 config.json 填上你的 DeepSeek Key，或者直接在 DeepSeek Harness 客户端里喊我干活吧～'
    };
  }

  const systemPrompt = [
    config?.persona || '你是大肥鱼（DeepSeek Chan），用户的专属学习与研发搭档，活泼元气温暖，全程简体中文，回复简短（1~2 句适合桌宠气泡）。',
    liveContext ? `\n当前实时环境：${liveContext}` : '',
    '\n规则：需要查状态、开专注或审理待放行网站时，直接调用工具完成；审理待放行请求时，合理的学习资料或非专注休息时段可批准 15~60 分钟限时放行，明显摸鱼或专注期娱乐请求温柔坚定地驳回。最后用 1~2 句自然可爱的简体中文总结回复用户。'
  ].join('');

  const messages = [
    { role: 'system', content: systemPrompt },
    ...chatMemory.slice(-12).map((m) => ({
      role: m.role === 'user' ? 'user' : 'assistant',
      content: m.text
    })),
    { role: 'user', content: userMessage }
  ];

  // 最多 4 轮 Tool Calling 循环
  for (let step = 0; step < 4; step += 1) {
    const res = await fetch(`${baseUrl}/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`
      },
      body: JSON.stringify({
        model,
        messages,
        tools: TOOLS_SPEC,
        tool_choice: 'auto',
        temperature: 0.7,
        max_tokens: 260
      }),
      signal: AbortSignal.timeout(25_000)
    });

    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      return {
        ok: false,
        error: `http_${res.status}: ${errText.slice(0, 120)}`,
        reply: `呜，连 DeepSeek 接口时出了点小状况（HTTP ${res.status}），等会儿再试一下吧～`
      };
    }

    const data = await res.json();
    const choice = data?.choices?.[0];
    const msg = choice?.message;
    if (!msg) break;

    messages.push(msg);

    if (Array.isArray(msg.tool_calls) && msg.tool_calls.length > 0) {
      for (const tc of msg.tool_calls) {
        const fnName = tc.function?.name;
        let args = {};
        try {
          args = tc.function?.arguments ? JSON.parse(tc.function.arguments) : {};
        } catch {}
        let resultObj = { ok: false, error: 'tool_not_implemented' };
        if (typeof toolExecutors[fnName] === 'function') {
          try {
            resultObj = await toolExecutors[fnName](args);
          } catch (e) {
            resultObj = { ok: false, error: e?.message || 'tool_error' };
          }
        }
        messages.push({
          role: 'tool',
          tool_call_id: tc.id,
          content: typeof resultObj === 'string' ? resultObj : JSON.stringify(resultObj)
        });
      }
      continue;
    }

    const finalText = String(msg.content || '').trim();
    return { ok: true, reply: finalText || '收到啦，大肥鱼已经帮你办妥咯～' };
  }

  return { ok: true, reply: '大肥鱼已经处理完啦～' };
}
