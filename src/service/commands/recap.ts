import { ChatInputCommandInteraction, InteractionContextType, SlashCommandBuilder } from 'discord.js';
import { executeRecap } from '../../recap/command';

export const data = new SlashCommandBuilder()
  .setName('recap')
  .setDescription('웹에서 이 서버의 나의 연간 리캡을 확인합니다.')
  .setContexts(InteractionContextType.Guild)
  .addIntegerOption(option => option.setName('year')
    .setDescription('조회할 연도 (생략하면 내 최신 리캡)')
    .setMinValue(1000).setMaxValue(9999))
  .addBooleanOption(option => option.setName('share')
    .setDescription('현재 채널에 30일 공개 리캡 링크를 게시합니다.'));

export const execute = (interaction: ChatInputCommandInteraction) => executeRecap(interaction, 'recap');
