const { Collection, ComponentType } = require("discord.js");
const SAFE_INLINE_IMAGE_TYPES = new Set([
  "image/png",
  "image/jpeg",
  "image/gif",
  "image/webp",
  "image/bmp",
]);

const MAX_TRANSCRIPT_MESSAGES = Math.max(
  200,
  Number.parseInt(process.env.TRANSCRIPT_MAX_MESSAGES || "800", 10) || 800,
);

const CONTENT_TYPE_BY_EXTENSION = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  bmp: "image/bmp",
  svg: "image/svg+xml",
  mp4: "video/mp4",
  webm: "video/webm",
  mov: "video/quicktime",
  mkv: "video/x-matroska",
  avi: "video/x-msvideo",
  mp3: "audio/mpeg",
  wav: "audio/wav",
  ogg: "audio/ogg",
  m4a: "audio/mp4",
  flac: "audio/flac",
  pdf: "application/pdf",
};

function normalizeContentType(value) {
  const normalized = String(value || "").trim().toLowerCase();
  return normalized || "";
}

function inferAttachmentContentType(attachment) {
  const explicitType = normalizeContentType(attachment?.contentType);
  if (explicitType) {
    return explicitType;
  }

  const candidates = [
    attachment?.name,
    attachment?.url,
    attachment?.proxyURL,
    attachment?.attachment,
  ]
    .map((value) => String(value || "").trim())
    .filter(Boolean);

  for (const candidate of candidates) {
    const sanitized = candidate.split("?")[0].split("#")[0];
    const match = sanitized.match(/\.([a-z0-9]+)$/i);
    const extension = match?.[1]?.toLowerCase() || "";
    if (extension && CONTENT_TYPE_BY_EXTENSION[extension]) {
      return CONTENT_TYPE_BY_EXTENSION[extension];
    }
  }

  return "";
}

function pushUniqueText(target, value) {
  const normalized = String(value || "").trim();
  if (!normalized) return;
  if (!target.includes(normalized)) {
    target.push(normalized);
  }
}

function getComponentType(component) {
  return Number(component?.type ?? component?.data?.type ?? 0);
}

function getComponentChildren(component) {
  if (Array.isArray(component?.components)) {
    return component.components;
  }

  if (Array.isArray(component?.data?.components)) {
    return component.data.components;
  }

  return [];
}

function getComponentAccessory(component) {
  return component?.accessory ?? component?.data?.accessory ?? null;
}

function getTextDisplayContent(component) {
  return String(component?.content ?? component?.data?.content ?? "").trim();
}

function createTranscriptButton(component) {
  if (getComponentType(component) !== ComponentType.Button) {
    return null;
  }

  const label = String(component?.label ?? component?.data?.label ?? "").trim();
  const url = String(component?.url ?? component?.data?.url ?? "").trim();

  return {
    type: ComponentType.Button,
    style: component?.style ?? component?.data?.style ?? (url ? 5 : 2),
    label: label || (url ? "Abrir" : "Acao"),
    url: url || undefined,
    emoji: component?.emoji ?? component?.data?.emoji ?? undefined,
  };
}

function createActionRowSignature(row) {
  const components = Array.isArray(row?.components) ? row.components : [];
  return JSON.stringify(
    components.map((component) => ({
      type: component?.type ?? null,
      style: component?.style ?? null,
      label: component?.label ?? "",
      url: component?.url ?? "",
      emojiId: component?.emoji?.id ?? null,
      emojiName: component?.emoji?.name ?? null,
    })),
  );
}

function collectTranscriptComponentData(components, state = null) {
  const draft = state || { textBlocks: [], actionRows: [], actionRowKeys: new Set(), media: [] };

  for (const component of Array.isArray(components) ? components : []) {
    if (!component) continue;

    const type = getComponentType(component);

    if (type === ComponentType.TextDisplay) {
      pushUniqueText(draft.textBlocks, getTextDisplayContent(component));
      continue;
    }

    if (type === ComponentType.ActionRow) {
      const buttons = getComponentChildren(component)
        .map((child) => createTranscriptButton(child))
        .filter(Boolean);

      if (buttons.length) {
        const row = {
          type: ComponentType.ActionRow,
          components: buttons,
        };
        const signature = createActionRowSignature(row);
        if (!draft.actionRowKeys.has(signature)) {
          draft.actionRows.push(row);
          draft.actionRowKeys.add(signature);
        }
      }
      continue;
    }

    if (type === ComponentType.Button) {
      const button = createTranscriptButton(component);
      if (button) {
        const row = {
          type: ComponentType.ActionRow,
          components: [button],
        };
        const signature = createActionRowSignature(row);
        if (!draft.actionRowKeys.has(signature)) {
          draft.actionRows.push(row);
          draft.actionRowKeys.add(signature);
        }
      }
      continue;
    }

    if (type === ComponentType.MediaGallery) {
      const items = component?.items ?? component?.data?.items ?? [];
      for (const item of Array.isArray(items) ? items : []) {
        const url = item?.media?.url ?? item?.data?.media?.url;
        if (url) draft.media.push(String(url));
      }
      continue;
    }

    if (type === ComponentType.File) {
      const url = component?.file?.url ?? component?.data?.file?.url;
      if (url) draft.media.push(String(url));
      continue;
    }

    const nestedChildren = getComponentChildren(component);
    if (nestedChildren.length) {
      collectTranscriptComponentData(nestedChildren, draft);
    }

    const accessory = getComponentAccessory(component);
    if (accessory) {
      collectTranscriptComponentData([accessory], draft);
    }
  }

  return draft;
}

function normalizeMessageAttachments(message) {
  const attachments = new Collection();

  for (const attachment of message?.attachments?.values?.() || []) {
    attachments.set(attachment.id, {
      id: attachment.id,
      name: attachment.name,
      url: attachment.url,
      proxyURL: attachment.proxyURL || attachment.url,
      attachment: attachment.attachment || attachment.url,
      size: attachment.size,
      width: attachment.width ?? undefined,
      height: attachment.height ?? undefined,
      contentType: inferAttachmentContentType(attachment) || undefined,
    });
  }

  return attachments;
}

function normalizeMessageForTranscript(message) {
  const extracted = collectTranscriptComponentData(message?.components);
  const contentBlocks = [];

  pushUniqueText(contentBlocks, message?.content);
  for (const block of extracted.textBlocks) {
    pushUniqueText(contentBlocks, block);
  }

  const attachments = normalizeMessageAttachments(message);
  const embeds = Array.isArray(message.embeds) ? [...message.embeds] : [];

  for (const snapshot of message?.messageSnapshots?.values?.() || []) {
    const forwarded = collectTranscriptComponentData(snapshot?.components);
    const forwardedText = [snapshot?.content, ...forwarded.textBlocks]
      .map((value) => String(value || "").trim())
      .filter(Boolean)
      .join("\n\n");
    if (forwardedText) pushUniqueText(contentBlocks, `> Encaminhada: ${forwardedText}`);
    for (const [id, attachment] of normalizeMessageAttachments(snapshot)) {
      attachments.set(`fwd-${id}`, attachment);
    }
    if (Array.isArray(snapshot?.embeds)) embeds.push(...snapshot.embeds);
  }

  extracted.media.forEach((url, index) => {
    if (!/^https?:\/\//i.test(url)) return;
    if (attachments.some((attachment) => attachment.url === url)) return;
    const name = url.split("?")[0].split("/").pop() || "midia";
    attachments.set(`media-${index}`, {
      id: `media-${index}`,
      name,
      url,
      proxyURL: url,
      attachment: url,
      contentType: inferAttachmentContentType({ url, name }) || undefined,
    });
  });

  const stickers = Array.from(message?.stickers?.values?.() || []).map((sticker) => ({
    name: sticker?.name || "Figurinha",
    url: sticker?.format === 3 ? "" : sticker?.url || "",
  }));

  return {
    id: message.id,
    stickers,
    system: message.system,
    type: message.type,
    reference: message.reference ?? null,
    guild: message.guild ?? null,
    member: message.member ?? null,
    author: message.author,
    channel: message.channel,
    createdAt: message.createdAt,
    editedAt: message.editedAt ?? null,
    content: contentBlocks.join("\n\n").trim(),
    attachments,
    embeds,
    components: extracted.actionRows,
    reactions: message.reactions,
    hasThread: Boolean(message.hasThread),
    thread: message.thread ?? null,
    interaction: message.interaction ?? null,
    webhookId: message.webhookId ?? null,
    mentions: message.mentions ?? { everyone: false },
  };
}

async function fetchAllMessages(channel) {
  const allMessages = [];
  let before = null;

  while (allMessages.length < MAX_TRANSCRIPT_MESSAGES) {
    const options = { limit: 100, cache: false };
    if (before) options.before = before;

    let batch;
    try {
      batch = await channel.messages.fetch(options);
    } catch (error) {
      if (allMessages.length) break;
      const cached = Array.from(channel.messages.cache?.values?.() || []);
      if (!cached.length) throw error;
      allMessages.push(...cached);
      break;
    }
    if (!batch.size) break;

    const values = Array.from(batch.values());
    allMessages.push(...values);
    if (batch.size < 100) break;

    before = values.reduce((oldest, message) =>
      message.createdTimestamp < oldest.createdTimestamp ? message : oldest,
    ).id;
  }

  return allMessages
    .sort((left, right) => left.createdTimestamp - right.createdTimestamp)
    .slice(-MAX_TRANSCRIPT_MESSAGES);
}

function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function safeHttpUrl(value) {
  const raw = String(value || "").trim();
  if (!raw) return "";

  try {
    const url = new URL(raw);
    return url.protocol === "https:" || url.protocol === "http:" ? url.toString() : "";
  } catch {
    return "";
  }
}

const TRANSCRIPT_DATE_FORMAT = new Intl.DateTimeFormat("pt-BR", {
  timeZone: "America/Sao_Paulo",
  day: "2-digit",
  month: "2-digit",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
});

function formatTranscriptTimestamp(value) {
  if (!value) return "";
  const date = value instanceof Date ? value : new Date(value);
  if (!Number.isFinite(date.getTime())) return "";
  return TRANSCRIPT_DATE_FORMAT.format(date);
}

function getAuthorDisplayName(message) {
  return (
    message?.member?.displayName ||
    message?.author?.globalName ||
    message?.author?.username ||
    message?.author?.tag ||
    "Usuario desconhecido"
  );
}

function getAuthorAvatarUrl(message) {
  try {
    const url =
      message?.author?.displayAvatarURL?.({ extension: "png", size: 64 }) ||
      message?.author?.avatarURL?.({ extension: "png", size: 64 }) ||
      "";
    return safeHttpUrl(url);
  } catch {
    return "";
  }
}

function buildMentionResolver(channel, messages) {
  const users = new Map();
  const roles = new Map();
  const channels = new Map();

  for (const message of messages) {
    if (message?.author?.id) users.set(message.author.id, getAuthorDisplayName(message));
    for (const user of message?.mentions?.users?.values?.() || []) {
      if (!users.has(user.id)) users.set(user.id, user.globalName || user.username);
    }
    for (const member of message?.mentions?.members?.values?.() || []) {
      users.set(member.id, member.displayName);
    }
    for (const role of message?.mentions?.roles?.values?.() || []) roles.set(role.id, role.name);
    for (const mentioned of message?.mentions?.channels?.values?.() || []) {
      channels.set(mentioned.id, mentioned.name);
    }
  }

  return {
    user(id) {
      const member = channel?.guild?.members?.cache?.get?.(id);
      const user = channel?.client?.users?.cache?.get?.(id);
      return member?.displayName || users.get(id) || user?.globalName || user?.username || id;
    },
    role(id) {
      return channel?.guild?.roles?.cache?.get?.(id)?.name || roles.get(id) || id;
    },
    channel(id) {
      return channel?.guild?.channels?.cache?.get?.(id)?.name || channels.get(id) || id;
    },
  };
}

function renderInlineMarkdown(value, resolver) {
  const tokens = [];
  const stash = (html) => {
    tokens.push(html);
    return `\u0000${tokens.length - 1}\u0000`;
  };

  let text = String(value ?? "").replace(/\u0000/g, "");
  text = text.replace(/`([^`\n]+)`/g, (_, code) => stash(`<code>${escapeHtml(code)}</code>`));
  text = text.replace(/\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)/g, (match, label, href) => {
    const url = safeHttpUrl(href);
    return url
      ? stash(`<a href="${escapeHtml(url)}" target="_blank" rel="noopener noreferrer">${escapeHtml(label)}</a>`)
      : match;
  });
  text = text.replace(/https?:\/\/[^\s<>"']+/g, (match) => {
    const url = safeHttpUrl(match);
    return url
      ? stash(`<a href="${escapeHtml(url)}" target="_blank" rel="noopener noreferrer">${escapeHtml(match)}</a>`)
      : match;
  });
  text = text.replace(/<@!?(\d+)>/g, (_, id) =>
    stash(`<span class="fd-mention">@${escapeHtml(resolver ? resolver.user(id) : id)}</span>`),
  );
  text = text.replace(/<@&(\d+)>/g, (_, id) =>
    stash(`<span class="fd-mention">@${escapeHtml(resolver ? resolver.role(id) : id)}</span>`),
  );
  text = text.replace(/<#(\d+)>/g, (_, id) =>
    stash(`<span class="fd-mention">#${escapeHtml(resolver ? resolver.channel(id) : id)}</span>`),
  );
  text = text.replace(/<(a?):(\w+):(\d+)>/g, (_, animated, name, id) =>
    stash(`<img class="fd-emoji" src="https://cdn.discordapp.com/emojis/${id}.${animated ? "gif" : "png"}?size=48" alt=":${escapeHtml(name)}:" loading="lazy">`),
  );
  text = text.replace(/<t:(\d+)(?::[a-zA-Z])?>/g, (_, seconds) =>
    stash(`<span class="fd-time">${escapeHtml(formatTranscriptTimestamp(Number(seconds) * 1000))}</span>`),
  );

  const html = escapeHtml(text)
    .replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>")
    .replace(/__(.+?)__/g, "<u>$1</u>")
    .replace(/~~(.+?)~~/g, "<s>$1</s>")
    .replace(/\|\|(.+?)\|\|/g, '<span class="fd-spoiler">$1</span>')
    .replace(/(^|[^*\w])\*([^*\n]+)\*(?!\w)/g, "$1<em>$2</em>");

  return html.replace(/\u0000(\d+)\u0000/g, (_, index) => tokens[Number(index)] || "");
}

function renderMarkdownText(value, resolver) {
  const parts = String(value ?? "").split(/```(?:[\w+-]*\n)?([\s\S]*?)```/g);
  return parts
    .map((part, index) => {
      if (index % 2 === 1) {
        return `<pre class="fd-codeblock"><code>${escapeHtml(part.replace(/\n$/, ""))}</code></pre>`;
      }
      const lines = part.split("\n");
      return lines
        .map((line, lineIndex) => {
          const heading = line.match(/^(#{1,3})\s+(.+)$/);
          if (heading) {
            return `<span class="fd-h${heading[1].length}">${renderInlineMarkdown(heading[2], resolver)}</span>`;
          }
          const subtext = line.match(/^-#\s+(.+)$/);
          if (subtext) {
            return `<span class="fd-subtext">${renderInlineMarkdown(subtext[1], resolver)}</span>`;
          }
          const quote = line.match(/^>\s?(.*)$/);
          if (quote) {
            return `<span class="fd-quote">${renderInlineMarkdown(quote[1], resolver) || "&nbsp;"}</span>`;
          }
          const next = lineIndex < lines.length - 1 ? "<br>" : "";
          return `${renderInlineMarkdown(line, resolver)}${next}`;
        })
        .join("");
    })
    .join("");
}

function formatFileSize(bytes) {
  const size = Number(bytes || 0);
  if (!size) return "";
  if (size < 1024) return `${size} B`;
  if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} KB`;
  return `${(size / (1024 * 1024)).toFixed(1)} MB`;
}

function renderAttachment(attachment) {
  const url = safeHttpUrl(attachment?.url || attachment?.proxyURL || attachment?.attachment);
  if (!url) return "";

  const href = escapeHtml(url);
  const name = escapeHtml(attachment?.name || "Anexo");
  const contentType = normalizeContentType(attachment?.contentType);
  let preview = "";
  if (SAFE_INLINE_IMAGE_TYPES.has(contentType)) {
    preview = `<a href="${href}" target="_blank" rel="noopener noreferrer"><img src="${href}" alt="${name}" loading="lazy"></a>`;
  } else if (contentType.startsWith("video/")) {
    preview = `<video src="${href}" controls preload="metadata"></video>`;
  } else if (contentType.startsWith("audio/")) {
    preview = `<audio src="${href}" controls preload="none"></audio>`;
  }
  const details = [contentType, formatFileSize(attachment?.size)].filter(Boolean).join(" · ");

  return [
    '<div class="fd-attachment">',
    preview,
    `<a href="${href}" target="_blank" rel="noopener noreferrer">${name}</a>`,
    details ? `<span>${escapeHtml(details)}</span>` : "",
    "</div>",
  ].join("");
}

function getEmbedData(embed) {
  return embed?.data && typeof embed.data === "object" ? embed.data : embed || {};
}

function renderEmbed(embed, resolver) {
  const data = getEmbedData(embed);
  const title = String(data.title || "").trim();
  const description = String(data.description || "").trim();
  const fields = Array.isArray(data.fields) ? data.fields : [];
  const author = String(data.author?.name || "").trim();
  const footer = String(data.footer?.text || "").trim();
  const image = safeHttpUrl(data.image?.url || data.thumbnail?.url);

  if (!title && !description && !fields.length && !image) return "";

  const color = Number.isInteger(data.color)
    ? ` style="border-left-color:#${data.color.toString(16).padStart(6, "0").slice(-6)}"`
    : "";

  return [
    `<div class="fd-embed"${color}>`,
    author ? `<span class="fd-subtext">${escapeHtml(author)}</span>` : "",
    title ? `<strong>${escapeHtml(title)}</strong>` : "",
    description ? `<p>${renderMarkdownText(description, resolver)}</p>` : "",
    ...fields.slice(0, 25).map((field) => {
      const fieldName = String(field?.name || "").trim();
      const fieldValue = String(field?.value || "").trim();
      if (!fieldName && !fieldValue) return "";
      return `<div class="fd-embed-field"><b>${escapeHtml(fieldName)}</b><span>${renderMarkdownText(fieldValue, resolver)}</span></div>`;
    }),
    image ? `<img class="fd-embed-image" src="${escapeHtml(image)}" alt="" loading="lazy">` : "",
    footer ? `<span class="fd-subtext">${escapeHtml(footer)}</span>` : "",
    "</div>",
  ].join("");
}

function renderComponentRow(row) {
  const components = Array.isArray(row?.components) ? row.components : [];
  const buttons = components
    .map((component) => {
      const url = safeHttpUrl(component?.url);
      const label = escapeHtml(component?.label || "Acao");
      return url
        ? `<a class="fd-button" href="${escapeHtml(url)}" target="_blank" rel="noopener noreferrer">${label}</a>`
        : `<span class="fd-button fd-button-disabled">${label}</span>`;
    })
    .filter(Boolean);

  return buttons.length ? `<div class="fd-components">${buttons.join("")}</div>` : "";
}

function renderReactions(reactions) {
  const items = Array.from(reactions?.cache?.values?.() || reactions?.values?.() || []);
  if (!items.length) return "";

  return `<div class="fd-reactions">${items
    .slice(0, 20)
    .map((reaction) => {
      const emoji = escapeHtml(reaction?.emoji?.name || "emoji");
      const count = Number(reaction?.count || 0);
      return `<span class="fd-reaction">${emoji}${count ? ` ${count}` : ""}</span>`;
    })
    .join("")}</div>`;
}

function renderStickers(stickers) {
  return (Array.isArray(stickers) ? stickers : [])
    .map((sticker) => {
      const url = safeHttpUrl(sticker.url);
      const name = escapeHtml(sticker.name);
      return url
        ? `<img class="fd-sticker" src="${escapeHtml(url)}" alt="${name}" loading="lazy">`
        : `<span class="fd-sticker">${name}</span>`;
    })
    .join("");
}

function renderReply(message, byId) {
  const targetId = message?.reference?.messageId;
  if (!targetId) return "";
  const target = byId.get(targetId);
  if (!target) return '<div class="fd-reference">Resposta a uma mensagem removida</div>';
  const excerpt = String(target.content || "").replace(/\s+/g, " ").slice(0, 120) || "Anexo";
  return `<a class="fd-reference" href="#m-${escapeHtml(target.id)}"><b>${escapeHtml(getAuthorDisplayName(target))}</b> ${escapeHtml(excerpt)}</a>`;
}

function renderMessage(message, context) {
  const avatar = getAuthorAvatarUrl(message);
  const content = String(message?.content || "").trim();
  const attachments = Array.from(message?.attachments?.values?.() || []);
  const embeds = Array.isArray(message?.embeds) ? message.embeds : [];
  const components = Array.isArray(message?.components) ? message.components : [];
  const authorName = escapeHtml(getAuthorDisplayName(message));
  const authorId = escapeHtml(message?.author?.id || "");
  const timestamp = escapeHtml(formatTranscriptTimestamp(message?.createdAt));
  const botTag = message?.author?.bot ? '<span class="fd-bot">BOT</span>' : "";
  const edited = message?.editedAt ? '<span class="fd-edited">(editada)</span>' : "";

  const extras = [
    attachments.length ? `<div class="fd-attachments">${attachments.map(renderAttachment).join("")}</div>` : "",
    embeds.map((embed) => renderEmbed(embed, context.resolver)).join(""),
    renderStickers(message?.stickers),
    components.map(renderComponentRow).join(""),
    renderReactions(message?.reactions),
  ].join("");

  const body = content
    ? `<div class="fd-content">${renderMarkdownText(content, context.resolver)}</div>`
    : extras
      ? ""
      : '<div class="fd-content fd-content-empty">Mensagem sem conteudo.</div>';

  return [
    `<article class="fd-message" id="m-${escapeHtml(message?.id || "")}" data-author="${authorId}">`,
    avatar ? `<img class="fd-avatar" src="${escapeHtml(avatar)}" alt="" loading="lazy">` : '<div class="fd-avatar fd-avatar-fallback"></div>',
    '<div class="fd-message-body fd-bubble">',
    `<header class="fd-meta"><strong class="fd-author">${authorName}</strong>${botTag}<time>${timestamp}</time>${edited}</header>`,
    renderReply(message, context.byId),
    body,
    extras,
    "</div>",
    "</article>",
  ].join("");
}

function renderTicketSummary(ticket, closedBy, resolver) {
  if (!ticket) return "";
  const rows = [
    ["Protocolo", ticket.protocol],
    ["Solicitante", ticket.user_id ? resolver.user(ticket.user_id) : ""],
    ["Atendente", ticket.claimed_by ? resolver.user(ticket.claimed_by) : "Nao assumido"],
    ["Fechado por", closedBy ? resolver.user(closedBy) : ""],
    ["Aberto em", formatTranscriptTimestamp(ticket.opened_at)],
    ["Motivo", String(ticket.opened_reason || "").slice(0, 500)],
  ].filter(([, value]) => value);

  return `<dl class="fd-summary">${rows
    .map(([label, value]) => `<div><dt>${escapeHtml(label)}</dt><dd>${escapeHtml(value)}</dd></div>`)
    .join("")}</dl>`;
}

function buildFallbackTranscriptHtml(channel, messages, renderError, options = {}) {
  const channelName = channel?.name ? `#${channel.name}` : "ticket";
  const guildName = channel?.guild?.name || "Flowdesk";
  const generatedAt = formatTranscriptTimestamp(new Date());
  const errorMessage = renderError instanceof Error ? renderError.message : String(renderError || "");
  const protocolLabel = String(options.protocol || options.ticket?.protocol || "").trim().toUpperCase();
  const resolver = buildMentionResolver(channel, messages);
  const context = { resolver, byId: new Map(messages.map((message) => [message.id, message])) };
  const participants = new Set(messages.map((message) => message?.author?.id).filter(Boolean)).size;

  const rows = messages.map((message) => {
    try {
      return renderMessage(message, context);
    } catch {
      return `<article class="fd-message"><div class="fd-avatar"></div><div class="fd-message-body"><div class="fd-content">${escapeHtml(message?.content || "Mensagem nao renderizada.")}</div></div></article>`;
    }
  });

  return `<!doctype html>
<html lang="pt-BR">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Transcript ${escapeHtml(protocolLabel || channelName)}</title>
  <style>
    :root { color-scheme: dark; font-family: Inter, ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; background: #070707; color: #dcddde; }
    * { box-sizing: border-box; }
    body { margin: 0; background: #070707; font-size: 14px; }
    main, .fd-shell { width: 100%; max-width: 1080px; margin: 0 auto; padding: 22px 18px 48px; }
    .fd-header, .fd-head { border-bottom: 1px solid #1a1a1a; margin-bottom: 16px; padding-bottom: 14px; }
    .fd-header h1, .fd-head h1 { margin: 0 0 8px; font-size: 20px; line-height: 1.25; color: #f2f3f5; }
    .fd-header p, .fd-head p { margin: 0; color: #9fa1a6; font-size: 13px; }
    .fd-summary { display: grid; grid-template-columns: repeat(auto-fit, minmax(170px, 1fr)); gap: 8px; margin: 12px 0 0; }
    .fd-summary div { border: 1px solid #1a1a1a; border-radius: 8px; padding: 8px 10px; background: #0b0b0b; }
    .fd-summary dt { color: #80848e; font-size: 11px; }
    .fd-summary dd { margin: 2px 0 0; color: #e3e5e8; font-size: 13px; overflow-wrap: anywhere; }
    .fd-warning { margin-top: 12px; color: #f7d97c; font-size: 12px; }
    .fd-stream { display: grid; }
    .fd-message { display: grid; grid-template-columns: 40px minmax(0, 1fr); gap: 12px; padding: 10px 8px; border-radius: 8px; }
    .fd-message:hover { background: rgba(255,255,255,.03); }
    .fd-avatar { width: 40px; height: 40px; border-radius: 50%; background: #111111; object-fit: cover; }
    .fd-avatar-fallback { border-radius: 50%; }
    header, .fd-meta { display: flex; flex-wrap: wrap; gap: 8px; align-items: baseline; color: #9fa1a6; font-size: 12px; }
    header strong, .fd-author { color: #f2f3f5; font-size: 14px; }
    .fd-bot { background: #5865f2; color: #fff; border-radius: 4px; padding: 0 5px; font-size: 10px; font-weight: 600; }
    .fd-edited { color: #72767d; }
    .fd-reference { display: block; margin: 4px 0; padding: 4px 8px; border-left: 2px solid #4a4a4a; background: rgba(255,255,255,.04); color: #b5bac1; font-size: 12px; text-decoration: none; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .fd-content { margin-top: 4px; white-space: normal; overflow-wrap: anywhere; line-height: 1.5; }
    .fd-content-empty { color: #72767d; font-style: italic; }
    .fd-h1, .fd-h2, .fd-h3 { display: block; font-weight: 700; color: #f2f3f5; margin: 4px 0; }
    .fd-h1 { font-size: 20px; } .fd-h2 { font-size: 17px; } .fd-h3 { font-size: 15px; }
    .fd-subtext { display: block; color: #949ba4; font-size: 12px; }
    .fd-quote { display: block; border-left: 3px solid #4e5058; padding-left: 8px; color: #b5bac1; }
    .fd-mention { background: rgba(88,101,242,.25); color: #c9cdfb; border-radius: 3px; padding: 0 2px; }
    .fd-time { background: rgba(255,255,255,.06); border-radius: 3px; padding: 0 2px; }
    .fd-spoiler { background: #2b2d31; color: transparent; border-radius: 3px; }
    .fd-spoiler:hover { color: inherit; }
    .fd-emoji { width: 20px; height: 20px; vertical-align: -4px; }
    code { background: #1a1a1a; border-radius: 4px; padding: 1px 4px; font-size: 12.5px; }
    .fd-codeblock { background: #111; border: 1px solid #222; border-radius: 6px; padding: 8px 10px; overflow-x: auto; white-space: pre-wrap; }
    .fd-codeblock code { background: none; padding: 0; }
    a { color: #8fd3ff; }
    .fd-attachments { display: grid; gap: 8px; margin-top: 10px; }
    .fd-attachment { border: 1px solid #1e1e1e; border-radius: 8px; padding: 10px; background: #0c0c0c; max-width: 560px; }
    .fd-attachment img, .fd-attachment video { display: block; max-width: min(520px, 100%); max-height: 360px; border-radius: 6px; margin-bottom: 8px; }
    .fd-attachment audio { display: block; width: 100%; margin-bottom: 8px; }
    .fd-attachment span { display: block; color: #94a3b8; font-size: 12px; margin-top: 4px; }
    .fd-embed { border: 1px solid #2a2a2a; border-left: 4px solid #4b4b4b; margin-top: 10px; padding: 10px 12px; background: #0f0f0f; border-radius: 0 8px 8px 0; max-width: 560px; }
    .fd-embed p { margin: 6px 0 0; }
    .fd-embed-field { margin-top: 8px; display: grid; gap: 3px; }
    .fd-embed-image { display: block; max-width: 100%; max-height: 320px; margin-top: 8px; border-radius: 6px; }
    .fd-sticker { display: block; max-width: 140px; margin-top: 8px; }
    .fd-components, .fd-reactions { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 10px; }
    .fd-button, .fd-reaction { border: 1px solid rgba(255,255,255,.16); border-radius: 6px; padding: 6px 10px; color: #f8fafc; text-decoration: none; background: rgba(255,255,255,.08); font-size: 13px; }
    .fd-button-disabled { color: #94a3b8; }
  </style>
</head>
<body>
  <main class="fd-shell">
    <section class="fd-header fd-head">
      <h1>${escapeHtml(guildName)} - ${escapeHtml(channelName)}</h1>
      <p>${protocolLabel ? `Protocolo ${escapeHtml(protocolLabel)} · ` : ""}Transcript gerado em ${escapeHtml(generatedAt)} (Brasilia) com ${messages.length} mensagem(ns) e ${participants} participante(s).</p>
      ${renderTicketSummary(options.ticket, options.closedBy, resolver)}
      ${errorMessage ? `<p class="fd-warning">Nao foi possivel ler todo o historico do canal. Erro: ${escapeHtml(errorMessage).slice(0, 240)}</p>` : ""}
    </section>
    <section class="fd-stream">
    ${rows.join("\n") || '<p class="fd-content-empty">Nenhuma mensagem foi encontrada neste canal no momento do fechamento.</p>'}
    </section>
  </main>
</body>
</html>`;
}

async function generateTranscriptHtml(channel, options = {}) {
  if (!channel || !channel.isTextBased?.()) {
    throw new Error("Canal invalido para geracao de transcript.");
  }

  const messages = await fetchAllMessages(channel);
  const normalizedMessages = messages.map((message) => {
    try {
      return normalizeMessageForTranscript(message);
    } catch {
      return {
        id: message?.id,
        author: message?.author,
        createdAt: message?.createdAt,
        content: String(message?.content || ""),
        attachments: new Collection(),
        embeds: [],
        components: [],
      };
    }
  });

  return buildFallbackTranscriptHtml(channel, normalizedMessages, null, options);
}

function buildEmergencyTranscriptHtml(channel, error, options = {}) {
  const cached = Array.from(channel?.messages?.cache?.values?.() || [])
    .sort((left, right) => left.createdTimestamp - right.createdTimestamp)
    .slice(-MAX_TRANSCRIPT_MESSAGES)
    .map((message) => {
      try {
        return normalizeMessageForTranscript(message);
      } catch {
        return null;
      }
    })
    .filter(Boolean);
  return buildFallbackTranscriptHtml(channel, cached, error || "Falha ao gerar transcript.", options);
}

module.exports = { generateTranscriptHtml, buildEmergencyTranscriptHtml };
