import 'package:flutter/material.dart';
import 'package:mindmine/l10n/l10n.dart';
import 'package:mindmine/modules/agents/domain/models/agent.dart';
import 'package:mindmine/modules/agents/view/route_opener.dart';
import 'package:mindmine/modules/agents/view/settings_dialog/agent_settings_dialog.dart';
import 'package:mindmine_theme/mindmine_theme.dart';

const _presenceDotSize = 12.0;

class AgentCardHeader extends StatelessWidget {
  const AgentCardHeader({
    required this.agent,
    required this.onInventoryToggled,
    super.key,
  });

  final Agent agent;
  final VoidCallback onInventoryToggled;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final l10n = context.l10n;
    final (presenceColor, presenceLabel) = switch (agent.presence) {
      .inGame => (theme.colors.success, l10n.agentInGame),
      .joining => (theme.colors.warning, l10n.agentJoining),
      .offline => (theme.colors.destructive, l10n.agentOffline),
    };

    return Row(
      children: [
        Semantics(
          label: presenceLabel,
          child: Container(
            width: _presenceDotSize,
            height: _presenceDotSize,
            decoration: BoxDecoration(color: presenceColor, shape: .circle),
          ),
        ),
        const AppGap.g2(),
        Flexible(child: Text(agent.name, style: theme.textStyles.label())),
        if (agent.presence == .joining) ...[
          const AppGap.g2(),
          Flexible(
            child: ExcludeSemantics(
              child: Text(
                l10n.agentJoining,
                style: theme.textStyles.body(color: theme.colors.warning),
              ),
            ),
          ),
        ],
        const AppGap.g2(),
        RouteOpener(
          openRoute: (context) => showDialog<void>(
            context: context,
            builder: (_) => AgentSettingsDialog(agentName: agent.name),
          ),
          builder: (_, open) => IconButton(
            onPressed: open,
            tooltip: l10n.agentSettingsOf(agent.name),
            icon: const Icon(Icons.settings),
          ),
        ),
        TextButton(
          onPressed: onInventoryToggled,
          child: Text(
            l10n.inventoryTitle,
            semanticsLabel: l10n.inventoryOf(agent.name),
          ),
        ),
      ],
    );
  }
}
