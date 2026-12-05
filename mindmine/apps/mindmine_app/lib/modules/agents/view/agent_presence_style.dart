import 'package:flutter/widgets.dart';
import 'package:mindmine/l10n/l10n.dart';
import 'package:mindmine/modules/agents/domain/models/agent.dart';
import 'package:mindmine_theme/mindmine_theme.dart';

extension AgentPresenceStyle on AgentPresence {
  Color color(ThemeColorsData colors) => switch (this) {
    .inGame => colors.success,
    .joining => colors.warning,
    .offline => colors.mutedForeground,
  };

  String label(AppLocalizations l10n) => switch (this) {
    .inGame => l10n.agentInGame,
    .joining => l10n.agentJoining,
    .offline => l10n.agentOffline,
  };
}
