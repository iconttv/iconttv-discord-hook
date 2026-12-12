import {
  ActionRowBuilder, ButtonBuilder, ButtonStyle, ChatInputCommandInteraction, MessageFlags,
} from 'discord.js';
import logger from '../lib/logger';
import { getWebConfiguration } from '../service/webSessionService';
import { findGuildRecapYear } from './guildReader';
import { findMemberRecapYear, readMemberRecap } from './memberReader';
import { publishRecapCard } from './memberShare';
import { signRecapToken } from './token';

export async function executeRecap(interaction: ChatInputCommandInteraction, scope: 'recap' | 'guild-recap') {
  const guild = scope === 'guild-recap';
  const guildId = interaction.guildId;
  if (!guildId) {
    await interaction.reply({
      content: guild ? '서버에서만 실행할 수 있습니다.' : '서버에서만 리캡을 조회할 수 있어요.',
      flags: MessageFlags.Ephemeral,
    });
    return;
  }
  const memberId = interaction.user.id;
  const year = interaction.options.getInteger('year') ?? undefined;
  const share = !guild && interaction.options.getBoolean('share') === true;
  await interaction.deferReply(share ? {} : { flags: MessageFlags.Ephemeral });
  try {
    const missing = guild ? '해당 연도의 서버 리캡이 없습니다.'
      : year ? `이 서버에 내 ${year}년 리캡이 아직 없어요.` : '이 서버에 저장된 내 리캡이 아직 없어요.';
    if (share) {
      const { origin } = getWebConfiguration();
      const recap = await readMemberRecap(guildId, memberId, year);
      if (!recap) { await interaction.editReply(missing); return; }
      const id = await publishRecapCard(recap);
      await interaction.editReply({
        content: `${recap.year}년 나의 리캡 · 30일 공개 링크\n${origin}/recap/s/${id}`,
        allowedMentions: { parse: [] },
      });
      return;
    }
    const available = guild
      ? await findGuildRecapYear(guildId, year)
      : await findMemberRecapYear(guildId, memberId, year);
    if (available == null) { await interaction.editReply(missing); return; }
    const { origin, secret, ttl } = getWebConfiguration();
    const url = new URL(`/${scope}`, origin);
    const token = signRecapToken(guildId, memberId, available, Date.now() + ttl * 1000, secret, scope);
    url.hash = new URLSearchParams({ token }).toString();
    const button = new ButtonBuilder().setStyle(ButtonStyle.Link).setURL(url.href)
      .setLabel(guild ? '서버 리캡 열기' : '내 리캡 열기');
    await interaction.editReply({
      content: guild ? `${available} SERVER RECAP`
        : `${available}년 내 리캡이 준비됐어요. 이 개인 링크는 전달하지 마세요. 공유하려면 웹에서 ‘공유 링크 만들기’를 선택하세요.`,
      components: [new ActionRowBuilder<ButtonBuilder>().addComponents(button)],
    });
  } catch (error) {
    logger.error(`Discord /${guild ? 'recap-guild' : 'recap'} failed: ${error instanceof Error ? error.name : 'Unknown error'}`);
    await interaction.editReply(guild ? '서버 리캡을 열지 못했습니다.' : '리캡 링크를 만들지 못했어요. 잠시 후 다시 시도해 주세요.');
  }
}
