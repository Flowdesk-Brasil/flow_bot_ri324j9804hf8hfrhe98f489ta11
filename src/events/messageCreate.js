const {
  handleAiMention,
  observePotentialCommunityQuestion,
} = require("../services/aiMentionService");
const { handleAntiLinkMessage } = require("../services/antiLinkService");
const { handleAdminAssistantMessage } = require("../services/adminAssistantService");
const { observeSecurityLogMessageSnapshot } = require("../services/securityLogsService");
const { getOpenTicketByChannel } = require("../services/supabaseService");

const TICKET_CHANNEL_CACHE_TTL_MS = 60 * 1000;
const TICKET_CHANNEL_CACHE_MAX = 500;
const ticketChannelCache = new Map();

async function isOpenTicketChannelMessage(message) {
  if (!message?.guildId || !message.channelId) return false;
  if (message.author?.bot || message.webhookId) return false;

  const channelId = message.channel?.isThread?.()
    ? message.channel.parentId || message.channelId
    : message.channelId;
  const key = `${message.guildId}:${channelId}`;
  const cached = ticketChannelCache.get(key);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.isTicket;
  }

  const ticket = await getOpenTicketByChannel(message.guildId, channelId).catch(() => null);
  const isTicket = Boolean(ticket);
  if (ticketChannelCache.size >= TICKET_CHANNEL_CACHE_MAX) {
    ticketChannelCache.clear();
  }
  ticketChannelCache.set(key, {
    isTicket,
    expiresAt: Date.now() + TICKET_CHANNEL_CACHE_TTL_MS,
  });
  return isTicket;
}

module.exports = {
  name: "messageCreate",
  async execute(message, client) {
    try {
      observeSecurityLogMessageSnapshot(message);

      const antiLinkHandled = await handleAntiLinkMessage(message);
      if (antiLinkHandled) {
        return;
      }

      const adminHandled = await handleAdminAssistantMessage(message, client);
      if (adminHandled) {
        return;
      }

      // Tickets are handled by staff only; keep the general AI out of them.
      if (await isOpenTicketChannelMessage(message)) {
        return;
      }

      const mentionHandled = await handleAiMention(message, client);
      if (mentionHandled) {
        return;
      }

      await observePotentialCommunityQuestion(message, client);
    } catch (error) {
      console.error("[messageCreate] falha ao processar mensagem:", error);
    }
  },
};
