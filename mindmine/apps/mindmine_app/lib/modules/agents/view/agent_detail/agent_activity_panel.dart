import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:mindmine/l10n/l10n.dart';
import 'package:mindmine/modules/agents/domain/models/agent.dart';
import 'package:mindmine/modules/agents/domain/models/agent_state.dart';
import 'package:mindmine/modules/agents/infra/mutations/agent_mutations.dart';
import 'package:mindmine_theme/mindmine_theme.dart';

const _noValue = '-';
const _labelMinimumWidth = 220.0;

class AgentActivityPanel extends ConsumerWidget {
  const AgentActivityPanel({
    required this.agent,
    required this.activity,
    super.key,
  });

  final Agent agent;
  final AgentActivity? activity;

  void _order(WidgetRef ref, AgentOrder order) =>
      unawaited(runAgentOrder(ref, order: order, agentName: agent.name));

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final theme = Theme.of(context);
    final l10n = context.l10n;
    final activity = this.activity;

    return GlassPanel(
      isTinted: true,
      child: SizedBox(
        width: .infinity,
        child: Wrap(
          alignment: .spaceBetween,
          crossAxisAlignment: .center,
          spacing: theme.spacing.s4,
          runSpacing: theme.spacing.s3,
          children: [
            ConstrainedBox(
              constraints: const BoxConstraints(minWidth: _labelMinimumWidth),
              child: Column(
                mainAxisSize: .min,
                crossAxisAlignment: .start,
                children: [
                  Text(
                    l10n.statActivity,
                    style: theme.textStyles.caption(
                      color: theme.colors.mutedForeground,
                    ),
                  ),
                  const AppGap.g1(),
                  Text(
                    activity?.label ?? _noValue,
                    style: theme.textStyles.title(
                      color: switch (activity?.kind) {
                        .acting => theme.colors.foreground,
                        .idle || .other || null => theme.colors.mutedForeground,
                      },
                    ),
                  ),
                ],
              ),
            ),
            Wrap(
              spacing: theme.spacing.s2,
              runSpacing: theme.spacing.s2,
              children: [
                FilledButton(
                  onPressed: agent.isInGame
                      ? () => _order(ref, .stopAction)
                      : null,
                  child: Text(
                    l10n.stopAction,
                    semanticsLabel: l10n.stopActionOf(agent.name),
                  ),
                ),
                OutlinedButton(
                  onPressed: agent.isInGame
                      ? () => _order(ref, .stayStill)
                      : null,
                  child: Text(
                    l10n.stayStill,
                    semanticsLabel: l10n.stayStillOf(agent.name),
                  ),
                ),
                OutlinedButton(
                  onPressed: agent.isInGame
                      ? () => _order(ref, .moveFreely)
                      : null,
                  child: Text(
                    l10n.moveFreely,
                    semanticsLabel: l10n.moveFreelyOf(agent.name),
                  ),
                ),
              ],
            ),
          ],
        ),
      ),
    );
  }
}
