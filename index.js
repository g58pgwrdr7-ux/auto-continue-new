import { eventSource, event_types, saveSettingsDebounced } from "../../../../script.js";
import { extension_settings, getContext } from "../../../extensions.js";

const MODULE = "autoContinueUntilDone";

const defaultSettings = {
    enabled: true,
    maxContinues: 20,   // 安全上限
    minGrowth: 50,      // 续写后新增字数低于这个值，认为模型写完了，停止
    delayMs: 800,
};

let continueCount = 0;
let prevLen = -1;
let prevRawPos = -1;   // 触发续写前消息的原始字符位置，用于只清理续写部分的思维链
let lastActedSig = "";

function getSettings() {
    if (!extension_settings[MODULE]) extension_settings[MODULE] = structuredClone(defaultSettings);
    for (const k of Object.keys(defaultSettings)) {
        if (extension_settings[MODULE][k] === undefined) extension_settings[MODULE][k] = defaultSettings[k];
    }
    return extension_settings[MODULE];
}

function reset() { continueCount = 0; prevLen = -1; prevRawPos = -1; lastActedSig = ""; }

// 只清理 fromPos 之后新增内容里的 <thinking> 块，保留开头原有的思维链
function cleanThinkingAfterPos(idx, fromPos) {
    const ctx = getContext();
    const msg = ctx.chat[idx];
    if (!msg || msg.is_user || fromPos < 0) return;

    const newPart = msg.mes.slice(fromPos);
    if (!/<thinking>/i.test(newPart)) return;

    const cleaned = newPart.replace(/<thinking>[\s\S]*?<\/thinking>/gi, "").trim();
    msg.mes = msg.mes.slice(0, fromPos) + (cleaned ? "\n" + cleaned : "");

    // 更新 DOM 显示：只删续写追加部分的思维链标签
    const $mesText = $(`#chat .mes[mesid="${idx}"] .mes_text`);
    if ($mesText.length) {
        let html = $mesText.html();
        // 找到 fromPos 对应的大致位置并只替换后半段（粗略但实用）
        const marker = "autoContinueMarker_" + fromPos;
        // 直接对整段 HTML 做清理，但跳过第一个 <thinking> 块（保留开头思维链）
        const firstEnd = html.search(/<\/thinking>/i);
        if (firstEnd >= 0) {
            const after = html.slice(firstEnd + "</thinking>".length);
            html = html.slice(0, firstEnd + "</thinking>".length)
                + after.replace(/<thinking>[\s\S]*?<\/thinking>/gi, "").trim();
        } else {
            html = html.replace(/<thinking>[\s\S]*?<\/thinking>/gi, "").trim();
        }
        $mesText.html(html);
    }
}

async function triggerContinue() {
    const ctx = getContext();
    const chat = ctx.chat;
    // 记录触发前的消息原始长度，供清理时使用
    if (chat && chat.length > 0 && chat[chat.length - 1].mes) {
        prevRawPos = chat[chat.length - 1].mes.length;
    }
    try {
        if (typeof ctx.executeSlashCommandsWithOptions === "function") {
            await ctx.executeSlashCommandsWithOptions("/continue");
        } else if (typeof ctx.executeSlashCommands === "function") {
            await ctx.executeSlashCommands("/continue");
        } else {
            console.error(`[${MODULE}] 找不到执行斜杠命令的接口`);
        }
    } catch (e) {
        console.error(`[${MODULE}] 续写出错`, e);
    }
}

function maybeContinue() {
    const s = getSettings();
    if (!s.enabled) return;

    const ctx = getContext();
    const chat = ctx.chat;
    if (!chat || chat.length === 0) return;

    const last = chat[chat.length - 1];
    if (!last || last.is_user || last.is_system) return;

    const sig = chat.length + ":" + (last.mes ? last.mes.length : 0);
    if (sig === lastActedSig) return;

    // 清理本次续写追加的思维链（continueCount>0 说明已经触发过至少一次续写）
    if (continueCount > 0 && prevRawPos >= 0) {
        cleanThinkingAfterPos(chat.length - 1, prevRawPos);
    }

    const len = last.mes ? last.mes.replace(/<thinking>[\s\S]*?<\/thinking>/gi, "").replace(/\s/g, "").length : 0;

    if (continueCount >= s.maxContinues) {
        console.log(`[${MODULE}] 达到最大续写次数 (${s.maxContinues})，停止`);
        reset(); return;
    }

    if (continueCount > 0 && (len - prevLen) < s.minGrowth) {
        console.log(`[${MODULE}] 模型已写完，新增 ${len - prevLen} 字 < ${s.minGrowth}，停止`);
        reset(); return;
    }

    continueCount++;
    prevLen = len;
    lastActedSig = sig;
    console.log(`[${MODULE}] 自动续写 (${continueCount}/${s.maxContinues})，当前 ${len} 字`);
    setTimeout(triggerContinue, s.delayMs);
}

jQuery(async () => {
    const html = `
    <div class="inline-drawer"><div class="inline-drawer-toggle inline-drawer-header">
        <b>自动续写（写完为止）</b>
        <div class="inline-drawer-icon fa-solid fa-circle-chevron-down down"></div>
      </div>
      <div class="inline-drawer-content">
        <label class="checkbox_label"><input id="ac_enabled" type="checkbox"><span>启用</span></label>
        <label>最大续写次数（安全上限）<input id="ac_max" class="text_pole" type="number" min="1" max="50"></label>
        <label>停止阈值（新增字数低于此值视为写完）<input id="ac_growth" class="text_pole" type="number" min="1" max="500"></label>
      </div>
    </div>`;
    $("#extensions_settings").append(html);

    const s = getSettings();
    $("#ac_enabled").prop("checked", s.enabled).on("input", function(){ s.enabled=$(this).prop("checked"); saveSettingsDebounced(); });
    $("#ac_max").val(s.maxContinues).on("input", function(){ const v=parseInt($(this).val()); if(!isNaN(v)){s.maxContinues=v; saveSettingsDebounced();} });
    $("#ac_growth").val(s.minGrowth).on("input", function(){ const v=parseInt($(this).val()); if(!isNaN(v)){s.minGrowth=v; saveSettingsDebounced();} });

    eventSource.on(event_types.GENERATION_ENDED, maybeContinue);
    eventSource.on(event_types.MESSAGE_SENT, reset);
    console.log(`[${MODULE}] loaded`);
});
