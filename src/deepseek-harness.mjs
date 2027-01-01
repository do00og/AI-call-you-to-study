/**
 * DeepSeek Tool-Calling Harness（OpenAI 兼容接口，可选直聊增强）
 * - 默认无需 API Key 即可完整使用桌宠、专注守护与 DSH Skill CLI
 * - 若用户在 config.json 或环境变量配置 DEEPSEEK_API_KEY，双击大肥鱼可直接发起多轮 Function Calling 对话
 */

const TOOLS_SPEC = [
  {
    type: 'function',
    function: {
      name: 'get_focus_status',
      description: '查询当前大肥鱼专注守护状态、今日专注统计、实时窗口/听歌/手机状态、监督档位、成长等级与待审队列摘要',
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
          open_ended: { type: 'boolean', description: '用户要求不定时或自由专注时设为 true，忽略分钟数，手动结束' },
          goal_note: { type: 'string', description: '本轮小目标' },
          paper_mode: { type: 'boolean', description: '是否为纸笔做题模式（暂停电脑空闲误报）' }
        },
        required: ['subject']
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'finish_focus',
      description: '仅当用户明确要求结束本轮自由专注时调用。计入正常完成，不能结束倒计时。',
      parameters: { type: 'object', properties: {}, additionalProperties: false }
    }
  },
  {
    type: 'function',
    function: {
      name: 'get_pending_reviews',
      description: '查看当前待大肥鱼审理的网页、B 站或手机 App 灰区放行请求列表',
      parameters: { type: 'object', properties: {}, additionalProperties: false }
    }
  },
  {
    type: 'function',
    function: {
      name: 'review_pending_request',
      description: '批准或驳回一条待审网站/B站/手机 App 请求',
      parameters: {
        type: 'object',
        properties: {
          review_id: { type: 'string', description: '待审 ID' },
          decision: { type: 'string', enum: ['approve', 'reject'] },
          allow_minutes: { type: 'number', description: '批准限时放行分钟数（15~60）' },
          add_to_whitelist: { type: 'boolean', description: '是否将该 UP 主、域名或 App 加入长期白名单' },
          note: { type: 'string', description: '简短批复寄语' }
        },
        required: ['review_id', 'decision']
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'set_supervision_mode',
      description: '切换监督档位：normal（普通监督）/ strict（严格模式）/ companion（陪伴模式，仅提醒不强杀）',
      parameters: {
        type: 'object',
        properties: {
          mode: { type: 'string', enum: ['normal', 'strict', 'companion'] }
        },
        required: ['mode']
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
      reply: '大肥鱼目前处于免 Key 守护模式～你可以直接在 DeepSeek Harness 里喊我，或者在 config.json 填入 DeepSeek API Key 开启双击直聊哦！'
    };
  }

  const systemPrompt = [
    config?.persona || '你是大肥鱼（DeepSeek Chan），用户的专属学习与研发搭档，活泼元气温暖，全程简体中文，回复简短（1~2 句适合桌宠气泡）。',
    liveContext ? `\n当前实时环境：${liveContext}` : '',
    '\n规则：需要查状态、开专注、切监督模式或审理待放行网站时，直接调用工具完成；审理待放行请求时，合理的学习资料或非专注休息时段可批准 15~60 分钟限时放行，明显摸鱼或专注期娱乐请求温柔坚定地驳回。最后用 1~2 句自然可爱的简体中文总结回复用户。'
  ].join('');

  const messages = [
    { role: 'system', content: systemPrompt },
    ...chatMemory.slice(-12).map((m) => ({
      role: m.role === 'user' ? 'user' : 'assistant',
      content: m.text
    })),
    { role: 'user', content: userMessage }
  ];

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
    if (!msg) {
      return { ok: false, error: 'empty_choice', reply: '大肥鱼刚才走了下神，再跟我说一遍吧～' };
    }

    const toolCalls = Array.isArray(msg.tool_calls) ? msg.tool_calls : [];
    if (toolCalls.length === 0) {
      return {
        ok: true,
        reply: String(msg.content || '').trim() || '收到啦，大肥鱼继续陪着你！'
      };
    }

    messages.push(msg);
    for (const tc of toolCalls) {
      const fnName = tc?.function?.name;
      let args = {};
      try {
        args = tc?.function?.arguments ? JSON.parse(tc.function.arguments) : {};
      } catch {}
      const executor = toolExecutors[fnName];
      let output;
      if (typeof executor === 'function') {
        try {
          output = await executor(args);
        } catch (err) {
          output = { error: err?.message || 'tool_failed' };
        }
      } else {
        output = { error: `unknown_tool:${fnName}` };
      }
      messages.push({
        role: 'tool',
        tool_call_id: tc.id,
        content: JSON.stringify(output)
      });
    }
  }

  return { ok: true, reply: '操作已经处理好啦，继续加油哦～' };
}
