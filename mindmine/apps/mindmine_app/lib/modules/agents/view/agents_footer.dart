import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:mindmine/l10n/l10n.dart';
import 'package:mindmine/modules/agents/view/join_world_dialog.dart';
import 'package:mindmine/modules/agents/view/route_opener.dart';
import 'package:mindmine/shared/services/mind_server/mind_server_providers.dart';
import 'package:mindmine_theme/mindmine_theme.dart';

class AgentsFooter extends ConsumerWidget {
  const AgentsFooter({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final theme = Theme.of(context);
    final l10n = context.l10n;
    final isOnline = ref.watch(mindServerConnectionProvider).value ?? false;

    return ColoredBox(
      color: theme.colors.muted,
      child: Padding(
        padding: theme.edgeInsets.p4,
        child: Align(
          alignment: .centerLeft,
          heightFactor: 1,
          child: RouteOpener(
            openRoute: (context) => showDialog<void>(
              context: context,
              builder: (_) => const JoinWorldDialog(),
            ),
            builder: (_, open) => FilledButton(
              onPressed: isOnline ? open : null,
              child: Text(l10n.joinWorld),
            ),
          ),
        ),
      ),
    );
  }
}
