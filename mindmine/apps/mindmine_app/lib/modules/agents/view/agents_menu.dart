import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:mindmine/l10n/l10n.dart';
import 'package:mindmine/modules/agents/infra/mutations/server_mutations.dart';
import 'package:mindmine/modules/agents/view/agents_sidebar/sidebar_tile_label.dart';
import 'package:mindmine/modules/agents/view/confirm_dialog.dart';
import 'package:mindmine/shared/services/mind_server/mind_server_providers.dart';
import 'package:mindmine_theme/mindmine_theme.dart';

enum _MenuAction { disconnectAllAgents, fullShutdown }

class AgentsMenu extends ConsumerWidget {
  const AgentsMenu({super.key});

  Future<void> _run(
    BuildContext context,
    WidgetRef ref,
    _MenuAction action,
  ) async {
    switch (action) {
      case .disconnectAllAgents:
        await runServerCommand(ref, .disconnectAllAgents);
      case .fullShutdown:
        final isConfirmed = await showDialog<bool>(
          context: context,
          builder: (dialogContext) => ConfirmDialog(
            title: dialogContext.l10n.fullShutdown,
            message: dialogContext.l10n.shutdownConfirmMessage,
            confirmLabel: dialogContext.l10n.fullShutdown,
          ),
        );
        if (isConfirmed ?? false) await runServerCommand(ref, .shutdown);
    }
  }

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final theme = Theme.of(context);
    final l10n = context.l10n;
    final isOnline = ref.watch(mindServerConnectionProvider).value ?? false;

    return PopupMenuButton<_MenuAction>(
      tooltip: l10n.serverMenu,
      enabled: isOnline,
      onSelected: (action) => unawaited(_run(context, ref, action)),
      itemBuilder: (_) => [
        PopupMenuItem(
          value: .disconnectAllAgents,
          child: Text(l10n.disconnectAllAgents),
        ),
        PopupMenuItem(
          value: .fullShutdown,
          child: Text(
            l10n.fullShutdown,
            style: TextStyle(color: theme.colors.destructive),
          ),
        ),
      ],
      child: SidebarTileLabel(
        icon: Icons.dns_outlined,
        label: l10n.serverMenu,
        color: theme.colors.mutedForeground,
      ),
    );
  }
}
