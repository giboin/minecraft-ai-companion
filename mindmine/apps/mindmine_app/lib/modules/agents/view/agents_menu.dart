import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:mindmine/l10n/l10n.dart';
import 'package:mindmine/modules/agents/infra/mutations/server_mutations.dart';
import 'package:mindmine/modules/agents/view/settings_dialog/create_agent_dialog.dart';
import 'package:mindmine/modules/agents/view/shutdown_confirm_dialog.dart';
import 'package:mindmine/shared/services/mind_server/mind_server_providers.dart';
import 'package:mindmine_theme/mindmine_theme.dart';

enum _MenuAction { newAgent, disconnectAllAgents, fullShutdown }

class AgentsMenu extends ConsumerWidget {
  const AgentsMenu({super.key});

  Future<void> _run(
    BuildContext context,
    WidgetRef ref,
    _MenuAction action,
  ) async {
    switch (action) {
      case .newAgent:
        await showDialog<void>(
          context: context,
          builder: (_) => const CreateAgentDialog(),
        );
      case .disconnectAllAgents:
        await runServerCommand(ref, .disconnectAllAgents);
      case .fullShutdown:
        final isConfirmed = await showDialog<bool>(
          context: context,
          builder: (_) => const ShutdownConfirmDialog(),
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
      tooltip: l10n.settingsMenu,
      icon: const Icon(Icons.settings),
      enabled: isOnline,
      onSelected: (action) => unawaited(_run(context, ref, action)),
      itemBuilder: (_) => [
        PopupMenuItem(value: .newAgent, child: Text(l10n.newAgent)),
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
    );
  }
}
