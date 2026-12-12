import { ChatInputCommandInteraction, InteractionContextType, SlashCommandBuilder } from 'discord.js';
import { executeRecap } from '../../recap/command';

export const data = new SlashCommandBuilder()
  .setName('recap-guild').setDescription('이 서버의 연간 리캡을 엽니다.')
  .setContexts(InteractionContextType.Guild)
  .addIntegerOption(option => option.setName('year').setDescription('조회할 연도 (기본: 최신 리캡)')
    .setMinValue(1000).setMaxValue(9999));

export const execute = (interaction: ChatInputCommandInteraction) => executeRecap(interaction, 'guild-recap');
