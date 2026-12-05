import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:mindmine/l10n/l10n.dart';
import 'package:mindmine/shared/services/mind_server/mind_server_providers.dart';
import 'package:mindmine_theme/mindmine_theme.dart';

const _badgeRadius = 4.0;

class ServerStatusBadge extends ConsumerWidget {
  const ServerStatusBadge({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final theme = Theme.of(context);
    final l10n = context.l10n;
    final isConnected$ = ref.watch(mindServerConnectionProvider);
    final isConnected = isConnected$.value ?? false;

    return DecoratedBox(
      decoration: BoxDecoration(
        color: theme.colors.muted,
        borderRadius: const .all(.circular(_badgeRadius)),
      ),
      child: Padding(
        padding: theme.edgeInsets.p1_5,
        child: Text(
          isConnected ? l10n.serverOnline : l10n.serverOffline,
          style: theme.textStyles.caption(
            color: isConnected
                ? theme.colors.success
                : theme.colors.destructive,
          ),
        ),
      ),
    );
  }
}
