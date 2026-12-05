import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:mindmine/l10n/l10n.dart';
import 'package:mindmine/shared/services/mind_server/mind_server_providers.dart';
import 'package:mindmine_theme/mindmine_theme.dart';

class ServerStatusBadge extends ConsumerWidget {
  const ServerStatusBadge({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final theme = Theme.of(context);
    final l10n = context.l10n;
    final isConnected$ = ref.watch(mindServerConnectionProvider);
    final isConnected = isConnected$.value ?? false;

    return Row(
      spacing: theme.spacing.s2,
      children: [
        StatusDot(
          color: isConnected ? theme.colors.success : theme.colors.destructive,
        ),
        Flexible(
          child: Text(
            isConnected ? l10n.serverOnline : l10n.serverOffline,
            style: theme.textStyles.caption(
              color: isConnected
                  ? theme.colors.mutedForeground
                  : theme.colors.destructive,
            ),
          ),
        ),
      ],
    );
  }
}
