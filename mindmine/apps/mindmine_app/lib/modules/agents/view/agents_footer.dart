import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:mindmine/l10n/l10n.dart';
import 'package:mindmine/modules/agents/infra/mutations/server_mutations.dart';
import 'package:mindmine/modules/agents/view/destructive_button.dart';
import 'package:mindmine/modules/agents/view/join_world_dialog.dart';
import 'package:mindmine/modules/agents/view/route_opener.dart';
import 'package:mindmine/modules/agents/view/settings_dialog/create_agent_dialog.dart';
import 'package:mindmine/modules/agents/view/shutdown_confirm_dialog.dart';
import 'package:mindmine/shared/services/mind_server/mind_server_providers.dart';
import 'package:mindmine_theme/mindmine_theme.dart';

class AgentsFooter extends ConsumerWidget {
  const AgentsFooter({super.key});

  Future<void> _confirmShutdown(BuildContext context, WidgetRef ref) async {
    final isConfirmed = await showDialog<bool>(
      context: context,
      builder: (_) => const ShutdownConfirmDialog(),
    );
    if (isConfirmed ?? false) {
      unawaited(runServerCommand(ref, .shutdown));
    }
  }

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final theme = Theme.of(context);
    final l10n = context.l10n;
    final isOnline = ref.watch(mindServerConnectionProvider).value ?? false;

    return ColoredBox(
      color: theme.colors.muted,
      child: Padding(
        padding: theme.edgeInsets.p4,
        child: Wrap(
          alignment: .spaceBetween,
          spacing: theme.spacing.s3,
          runSpacing: theme.spacing.s2,
          children: [
            Wrap(
              spacing: theme.spacing.s3,
              runSpacing: theme.spacing.s2,
              children: [
                RouteOpener(
                  openRoute: (context) => showDialog<void>(
                    context: context,
                    builder: (_) => const JoinWorldDialog(),
                  ),
                  builder: (_, open) => FilledButton(
                    onPressed: isOnline ? open : null,
                    child: Text(l10n.joinWorld),
                  ),
                ),
                RouteOpener(
                  openRoute: (context) => showDialog<void>(
                    context: context,
                    builder: (_) => const CreateAgentDialog(),
                  ),
                  builder: (_, open) => OutlinedButton(
                    onPressed: isOnline ? open : null,
                    child: Text(l10n.newAgent),
                  ),
                ),
              ],
            ),
            Wrap(
              spacing: theme.spacing.s3,
              runSpacing: theme.spacing.s2,
              children: [
                OutlinedButton(
                  onPressed: isOnline
                      ? () => unawaited(
                          runServerCommand(ref, .disconnectAllAgents),
                        )
                      : null,
                  child: Text(l10n.disconnectAllAgents),
                ),
                RouteOpener(
                  openRoute: (context) => _confirmShutdown(context, ref),
                  builder: (_, open) => DestructiveButton(
                    label: l10n.fullShutdown,
                    onPressed: isOnline ? open : null,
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
