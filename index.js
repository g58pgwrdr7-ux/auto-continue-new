import { eventSource, event_types } from "../../../../script.js";
import * as extensions from "../../../extensions.js";

const getContext = extensions.getContext;
const setExtensionPrompt = extensions.setExtensionPrompt || null;
const removeExtensionPrompt = extensions.removeExtensionPrompt || null;

const CONTINUE_INJECT = "【续写指令】你正在续写被截断的上一条回复。禁止开启新的<thinking>思维链，禁止重新开始，禁止重复已有内容。直接从截断处接续，如在词语或句子中间截断就直接从那里继续写。";

const MODULE = "manualContinue";

let pendingClean = false;
let cleanFromPos = -1;

function getLastAiMsg() {
    const ctx = getContext();
    const chat = ctx.chat;
    if (!chat || chat.length === 0) return null;
    const last = chat[chat.length - 1];
    return (!last || last.is_user || last.is_system) ? null : last;
}

// 只清理 fromPos 之后新增内容里的思维链，保留开头原有的
function cleanThinkingAfterPos(idx, fromPos) {
    const ctx = getContext();
    const msg = ctx.chat[idx];
    if (!msg || fromPos < 0) return;

    const newPart = msg.mes.slice(fromPos);
    if (!/<thinking>/i.test(newPart)) return;

    msg.mes = msg.mes.slice(0, fromPos)
        + "\n" + newPart.replace(/<thinking>[\s\S]*?<\/thinking>/gi, "").trim();

    // 等酒馆渲染折叠块完成后再清 DOM
    setTimeout(() => {
        const $mesText = $(`#chat .mes[mesid="${idx}"] .mes_text`);
        if (!$mesText.length) return;

        // 酒馆把思维链渲染成折叠块，保留第一个，删后续续写追加的
        const $blocks = $mesText.find(".mes_reasoning, .reasoning_block, details");
        if ($blocks.length > 1) {
            $blocks.slice(1).remove();
            return;
        }

        // 没有折叠块则处理原始标签
        let html = $mesText.html();
        const firstEnd = html.search(/<\/thinking>/i);
        if (firstEnd >= 0) {
            const after = html.slice(firstEnd + "</thinking>".length);
            $mesText.html(
                html.slice(0, firstEnd + "</thinking>".length)
                + after.replace(/<thinking>[\s\S]*?<\/thinking>/gi, "").trim()
            );
        }
        console.log(`[${MODULE}] 已清除续写思维链`);
    }, 700);
}

async function triggerContinue() {
    const ctx = getContext();
    try {
        // 临时注入续写指令，阻止模型重新思考
        if (typeof setExtensionPrompt === "function") {
            setExtensionPrompt(MODULE + "_cont", CONTINUE_INJECT, 1, 0);
        }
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

function onGenerationEnded() {
    // 续写结束，立即移除临时注入的续写指令
    if (typeof removeExtensionPrompt === "function") {
        removeExtensionPrompt(MODULE + "_cont");
    }

    if (!pendingClean) return;
    pendingClean = false;

    const ctx = getContext();
    const chat = ctx.chat;
    if (!chat || chat.length === 0) return;
    cleanThinkingAfterPos(chat.length - 1, cleanFromPos);
}

jQuery(async () => {
    // 在发送按钮区域插入续写按钮
    const btnHtml = `<div id="mc_continue_btn" class="list-group-item flex-container flexGap5"
        title="手动续写（不含思维链）"
        style="cursor:pointer; padding: 8px 12px;">
        <i class="fa-solid fa-forward-step"></i>
        <span>续写</span>
    </div>`;

    // 依次尝试几个常见位置
    const locations = ["#send_form", "#rightSendForm", "#data_bank_wand_container", "#extensionsMenuButton"];
    let inserted = false;
    for (const sel of locations) {
        if ($(sel).length) {
            $(sel).before(btnHtml);
            inserted = true;
            break;
        }
    }
    if (!inserted) {
        // 兜底：插到发送按钮旁
        $("#send_but").before(btnHtml);
    }

    $("#mc_continue_btn").on("click", async () => {
        const msg = getLastAiMsg();
        if (!msg) { console.warn(`[${MODULE}] 没有可续写的 AI 消息`); return; }

        cleanFromPos = msg.mes ? msg.mes.length : 0;
        pendingClean = true;
        console.log(`[${MODULE}] 手动续写，当前消息长度 ${cleanFromPos}`);
        await triggerContinue();
    });

    eventSource.on(event_types.GENERATION_ENDED, onGenerationEnded);
    console.log(`[${MODULE}] loaded — 手动续写按钮已添加`);
});
