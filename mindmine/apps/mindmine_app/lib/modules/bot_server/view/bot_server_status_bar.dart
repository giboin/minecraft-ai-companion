import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:mindmine/l10n/l10n.dart';
import 'package:mindmine/modules/bot_server/domain/models/bot_server_state.dart';
import 'package:mindmine/modules/bot_server/infra/bot_server_providers.dart';
import 'package:mindmine/modules/bot_server/infra/mutations/bot_server_mutations.dart';
import 'package:mindmine/shared/services/mind_server/mind_server_providers.dart';
import 'package:mindmine_theme/mindmine_theme.dart';

class BotServerStatusBar extends ConsumerWidget {
  const BotServerStatusBar({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final theme = Theme.of(context);
    final l10n = context.l10n;
    final server = ref.watch(botServerProvider).value;
    final isOnline = ref.watch(mindServerConnectionProvider).value ?? false;

    final (status, statusColor, canRestart) = switch ((server, isOnline)) {
      (BotServerFailed(:final reason), _) => (
        l10n.botServerFailed(reason),
        theme.colors.destructive,
        true,
      ),
      (BotServerRunning() || null, false) => (
        l10n.botServerStarting,
        theme.colors.foreground,
        false,
      ),
      (BotServerRunning() || null, true) => (null, null, false),
    };
    if (status == null) return const SizedBox.shrink();

    return Material(
      color: theme.colors.background,
      child: Container(
        width: .infinity,
        padding: theme.edgeInsets.p4,
        child: Wrap(
          alignment: .spaceBetween,
          crossAxisAlignment: .center,
          spacing: theme.spacing.s3,
          runSpacing: theme.spacing.s2,
          children: [
            Semantics(
              liveRegion: true,
              child: Text(
                status,
                style: theme.textStyles.caption(color: statusColor),
              ),
            ),
            if (canRestart)
              TextButton(
                onPressed: () => unawaited(runRestartBotServer(ref)),
                child: Text(l10n.botServerRestart),
              ),
          ],
        ),
      ),
    );
  }
}
