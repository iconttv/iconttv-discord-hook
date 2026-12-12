import type { MessageRow, VoiceRow } from './stats';

type Snapshot = { at: number; name: string };

function remember(names: Map<string, Snapshot>, id: string, name: string | null | undefined, at: number) {
  const value = name?.trim();
  if (!value) return;
  const prev = names.get(id);
  if (!prev || at > prev.at || (at === prev.at && value < prev.name)) {
    names.set(id, { at, name: value });
  }
}

// One directory per guild/year. A later missing snapshot never erases a known name.
export class RecapNames {
  private guilds = new Map<string, Snapshot>();
  private members = new Map<string, Snapshot>();
  private channels = new Map<string, Snapshot>();

  add(row: MessageRow | VoiceRow) {
    const at = 'createdAt' in row ? row.createdAt.getTime() : row.end;
    remember(this.guilds, row.guildId, row.guildName, at);
    remember(this.channels, row.channelId, row.channelName, at);
    if ('senderId' in row) remember(this.members, row.senderId, row.senderName, at);
    else remember(this.members, row.memberId, row.memberName, at);
  }

  guild(id: string) { return this.guilds.get(id)?.name ?? null; }
  channel(id: string) { return this.channels.get(id)?.name ?? null; }
  member(id: string) { return this.members.get(id)?.name ?? null; }
}
