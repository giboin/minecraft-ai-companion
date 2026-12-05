import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:mindmine/l10n/l10n.dart';
import 'package:mindmine/modules/agents/domain/models/agent.dart';
import 'package:mindmine/modules/agents/infra/mutations/agent_mutations.dart';
import 'package:mindmine/modules/agents/view/agent_card/agent_message_field.dart';
import 'package:mindmine_theme/mindmine_theme.dart';

class AgentControls extends ConsumerWidget {
  const AgentControls({required this.agent, super.key});

  final Agent agent;

  void _order(WidgetRef ref, AgentOrder order) =>
      unawaited(runAgentOrder(ref, order: order, agentName: agent.name));

  void _run(WidgetRef ref, AgentCommand command) =>
      unawaited(runAgentCommand(ref, command: command, agentName: agent.name));

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final theme = Theme.of(context);
    final l10n = context.l10n;
    final agentName = agent.name;
    final (
      connectionLabel,
      connectionSemanticLabel,
      connectionCommand,
    ) = switch (agent.presence) {
      .inGame => (
        l10n.disconnect,
        l10n.disconnectOf(agentName),
        AgentCommand.disconnect,
      ),
      .joining => (l10n.connecting, l10n.connecting, null),
      .offline => (
        l10n.connect,
        l10n.connectOf(agentName),
        AgentCommand.connect,
      ),
    };

    return Column(
      crossAxisAlignment: .stretch,
      children: [
        AgentMessageField(agent: agent),
        const AppGap.g2(),
        Wrap(
          spacing: theme.spacing.s2,
          runSpacing: theme.spacing.s2,
          children: [
            _ControlButton(
              label: l10n.stopAction,
              semanticLabel: l10n.stopActionOf(agentName),
              onPressed: agent.isInGame ? () => _order(ref, .stopAction) : null,
            ),
            _ControlButton(
              label: l10n.stayStill,
              semanticLabel: l10n.stayStillOf(agentName),
              onPressed: agent.isInGame ? () => _order(ref, .stayStill) : null,
            ),
            _ControlButton(
              label: l10n.restart,
              semanticLabel: l10n.restartOf(agentName),
              onPressed: agent.isInGame ? () => _run(ref, .restart) : null,
            ),
            _ControlButton(
              label: connectionLabel,
              semanticLabel: connectionSemanticLabel,
              onPressed: connectionCommand == null
                  ? null
                  : () => _run(ref, connectionCommand),
            ),
            _ControlButton(
              label: l10n.remove,
              semanticLabel: l10n.removeOf(agentName),
              color: theme.colors.destructive,
              onPressed: () => _run(ref, .remove),
            ),
          ],
        ),
      ],
    );
  }
}

class _ControlButton extends StatelessWidget {
  const _ControlButton({
    required this.label,
    required this.semanticLabel,
    required this.onPressed,
    this.color,
  });

  final String label;
  final String semanticLabel;
  final VoidCallback? onPressed;
  final Color? color;

  @override
  Widget build(BuildContext context) {
    return OutlinedButton(
      style: OutlinedButton.styleFrom(foregroundColor: color),
      onPressed: onPressed,
      child: Text(label, semanticsLabel: semanticLabel),
    );
  }
}
