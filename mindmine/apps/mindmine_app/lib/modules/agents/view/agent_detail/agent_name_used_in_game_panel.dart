import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:mindmine/l10n/l10n.dart';
import 'package:mindmine/modules/agents/infra/mutations/agent_mutations.dart';
import 'package:mindmine_theme/mindmine_theme.dart';

class AgentNameUsedInGamePanel extends ConsumerWidget {
  const AgentNameUsedInGamePanel({
    required this.agentName,
    required this.onRename,
    super.key,
  });

  final String agentName;
  final VoidCallback onRename;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final theme = Theme.of(context);
    final l10n = context.l10n;

    return GlassPanel(
      isTinted: true,
      child: SizedBox(
        width: .infinity,
        child: Column(
          crossAxisAlignment: .start,
          spacing: theme.spacing.s3,
          children: [
            Row(
              spacing: theme.spacing.s3,
              children: [
                Icon(Icons.people_outline, color: theme.colors.warning),
                Flexible(
                  child: Semantics(
                    liveRegion: true,
                    child: Text(
                      l10n.nameUsedInGameTitle(agentName),
                      style: theme.textStyles.title(),
                    ),
                  ),
                ),
              ],
            ),
            Text(
              l10n.nameUsedInGameMessage,
              style: theme.textStyles.body(color: theme.colors.mutedForeground),
            ),
            Wrap(
              spacing: theme.spacing.s2,
              runSpacing: theme.spacing.s2,
              children: [
                FilledButton(
                  onPressed: onRename,
                  child: Text(l10n.renameAgent),
                ),
                OutlinedButton(
                  onPressed: () => unawaited(
                    runAgentCommand(
                      ref,
                      command: .connect,
                      agentName: agentName,
                    ),
                  ),
                  child: Text(l10n.connectInPlaceOf(agentName)),
                ),
              ],
            ),
          ],
        ),
      ),
    );
  }
}
