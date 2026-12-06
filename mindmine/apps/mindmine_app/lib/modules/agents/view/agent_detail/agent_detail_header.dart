import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:mindmine/l10n/l10n.dart';
import 'package:mindmine/modules/agents/domain/models/agent.dart';
import 'package:mindmine/modules/agents/infra/mutations/agent_mutations.dart';
import 'package:mindmine/modules/agents/view/agent_detail/agent_name_editor.dart';
import 'package:mindmine/modules/agents/view/agent_presence_style.dart';
import 'package:mindmine/modules/agents/view/confirm_dialog.dart';
import 'package:mindmine/modules/agents/view/feedback_dialog.dart';
import 'package:mindmine/modules/agents/view/route_opener.dart';
import 'package:mindmine/modules/agents/view/settings_dialog/agent_settings_dialog.dart';
import 'package:mindmine_theme/mindmine_theme.dart';

const _pillAlpha = 0.14;
const _pillBorderAlpha = 0.25;

class AgentDetailHeader extends ConsumerWidget {
  const AgentDetailHeader({
    required this.agent,
    required this.onRenamed,
    super.key,
  });

  final Agent agent;
  final ValueChanged<String> onRenamed;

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

    return Wrap(
      alignment: .spaceBetween,
      crossAxisAlignment: .center,
      spacing: theme.spacing.s4,
      runSpacing: theme.spacing.s3,
      children: [
        Row(
          mainAxisSize: .min,
          children: [
            Flexible(
              child: AgentNameEditor(
                agentName: agentName,
                onRenamed: onRenamed,
              ),
            ),
            const AppGap.g3(),
            _PresencePill(presence: agent.presence),
          ],
        ),
        Wrap(
          spacing: theme.spacing.s2,
          runSpacing: theme.spacing.s2,
          children: [
            RouteOpener(
              openRoute: (context) => showDialog<void>(
                context: context,
                builder: (_) => AgentSettingsDialog(agentName: agentName),
              ),
              builder: (_, open) => OutlinedButton(
                onPressed: open,
                child: Text(
                  l10n.agentSettings,
                  semanticsLabel: l10n.agentSettingsOf(agentName),
                ),
              ),
            ),
            OutlinedButton(
              onPressed: agent.isInGame ? () => _run(ref, .restart) : null,
              child: Text(
                l10n.restart,
                semanticsLabel: l10n.restartOf(agentName),
              ),
            ),
            OutlinedButton(
              onPressed: connectionCommand == null
                  ? null
                  : () => _run(ref, connectionCommand),
              child: Text(
                connectionLabel,
                semanticsLabel: connectionSemanticLabel,
              ),
            ),
            RouteOpener(
              openRoute: (context) => showDialog<void>(
                context: context,
                builder: (_) => FeedbackDialog(agentName: agentName),
              ),
              builder: (_, open) => OutlinedButton(
                onPressed: open,
                child: Text(
                  l10n.feedbackTitle,
                  semanticsLabel: l10n.feedbackTitleOf(agentName),
                ),
              ),
            ),
            RouteOpener(
              openRoute: (context) async {
                // ignore: mindmine_lints/avoid_comments, a workaround
                // The header can leave the tree while the dialog is open (a
                // resize, another bot): the container outlives it.
                final container = ProviderScope.containerOf(
                  context,
                  listen: false,
                );
                final isConfirmed = await showConfirmDialog(
                  context,
                  title: l10n.removeOf(agentName),
                  message: l10n.removeConfirmMessage(agentName),
                  confirmLabel: l10n.remove,
                );
                if (!isConfirmed) return;
                await runAgentCommand(
                  container,
                  command: .remove,
                  agentName: agentName,
                );
              },
              builder: (_, open) => OutlinedButton(
                style: OutlinedButton.styleFrom(
                  foregroundColor: theme.colors.destructive,
                ),
                onPressed: open,
                child: Text(
                  l10n.remove,
                  semanticsLabel: l10n.removeOf(agentName),
                ),
              ),
            ),
          ],
        ),
      ],
    );
  }
}

class _PresencePill extends StatelessWidget {
  const _PresencePill({required this.presence});

  final AgentPresence presence;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final l10n = context.l10n;
    final color = presence.color(theme.colors);

    return DecoratedBox(
      decoration: ShapeDecoration(
        color: color.withValues(alpha: _pillAlpha),
        shape: StadiumBorder(
          side: BorderSide(color: color.withValues(alpha: _pillBorderAlpha)),
        ),
      ),
      child: Padding(
        padding: .symmetric(
          horizontal: theme.spacing.s2_5,
          vertical: theme.spacing.s1,
        ),
        child: Row(
          mainAxisSize: .min,
          spacing: theme.spacing.s1_5,
          children: [
            StatusDot(color: color),
            Text(
              presence.label(l10n),
              style: theme.textStyles.caption(color: color),
            ),
          ],
        ),
      ),
    );
  }
}
