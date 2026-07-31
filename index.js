import { eventSource, event_types } from "../../../../script.js";
import * as extensions from "../../../extensions.js";

const getContext = extensions.getContext;

const MODULE = "manualContinue";

function log(...a) { console.log(`[${MODULE}]`, ...a); }
function toast(msg, type = "info") {
    if (typeof toastr !== "undefined") toastr[type](msg, "手动续写");
    else log(msg);
}

function getLastAiMsg() {
    const ctx = getContext();
    const chat = ctx.chat;
    if (!chat || chat.length === 0) return null;
    const last = chat[chat.length - 1];
    return (!last || last.is_user || last.is_system) ? null : last;
}

// 从 AI 返回内容中提取正文，去掉思维链、开场白，并检测重写
function extractContent(raw, originalMes) {
    if (!raw) return "";
    let text = raw
        .replace(/<thinking>[\s\S]*?<\/thinking>/gi, "")   // 完整思维链块
        .replace(/<thinking>[\s\S]*/gi, "")                 // 未闭合的思维链
        .trim();

    // 去掉常见开场白
    text = text.replace(/^(好的[，,]?\s*|以下(是)?(续写)?[：:]\s*|续写[：:]\s*)/i, "");
    text = text.trim();

    // 重写检测：取原消息前 40 个字符作为指纹，若出现在新内容里说明模型从头重写了
    if (originalMes && originalMes.length > 30) {
        const fingerprint = originalMes.trim().slice(0, 40);
        const rewriteIdx = text.indexOf(fingerprint);
        if (rewriteIdx >= 0) {
            text = text.slice(0, rewriteIdx).trim();
            log("检测到重写，已截断");
        }
    }

    return text;
}

// 把新内容追加到指定消息的 DOM 末尾
function appendToDom(msgIdx, appendText) {
    setTimeout(() => {
        const $mesText = $(`#chat .mes[mesid="${msgIdx}"] .mes_text`);
        if (!$mesText.length) return;
        const lines = appendText.split("\n");
        lines.forEach((line, i) => {
            if (i > 0) $mesText.append($("<br>"));
            if (line) $mesText.append(document.createTextNode(line));
        });
        log("DOM 追加完成");
    }, 200);
}

async function triggerContinue() {
    const ctx = getContext();
    const lastMsg = getLastAiMsg();
    if (!lastMsg) { log("没有可续写的 AI 消息"); return; }

    if (typeof ctx.generateQuietPrompt !== "function") {
        toast("找不到 generateQuietPrompt 接口", "error");
        return;
    }

    const msgIdx = ctx.chat.indexOf(lastMsg);
    const originalMes = lastMsg.mes;

    const prompt = "续写上一条被截断的回复，直接从截断处接续，禁止重复已有内容，禁止开场白。";

    toast("正在续写…");

    let raw;
    try {
        raw = await ctx.generateQuietPrompt(prompt, false, false);
    } catch (e) {
        log("generateQuietPrompt 出错", e);
        toast("生成出错", "error");
        return;
    }

    if (!raw) { toast("续写无返回", "error"); return; }

    const content = extractContent(raw, originalMes);
    if (!content) { toast("续写内容为空", "warning"); return; }

    log("续写内容长度", content.length);

    lastMsg.mes = originalMes + content;

    if (typeof ctx.saveChat === "function") {
        ctx.saveChat().catch(e => log("saveChat 失败", e));
    }

    appendToDom(msgIdx, content);
    toast("续写完成", "success");
}

jQuery(async () => {
    const btnHtml = `<div id="mc_continue_btn" class="list-group-item flex-container flexGap5"
        title="手动续写（不含思维链）"
        style="cursor:pointer; padding: 8px 12px;">
        <i class="fa-solid fa-forward-step"></i>
        <span>续写</span>
    </div>`;

    const locations = ["#send_form", "#rightSendForm", "#data_bank_wand_container", "#extensionsMenuButton"];
    let inserted = false;
    for (const sel of locations) {
        if ($(sel).length) { $(sel).before(btnHtml); inserted = true; break; }
    }
    if (!inserted) $("#send_but").before(btnHtml);

    $("#mc_continue_btn").on("click", async () => { await triggerContinue(); });

    log("loaded — 手动续写按钮已添加（generateQuietPrompt 模式）");
});
