import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:mindmine/l10n/l10n.dart';
import 'package:mindmine/modules/agents/view/join_world/join_world_dialog.dart';
import 'package:mindmine/modules/agents/view/route_opener.dart';
import 'package:mindmine/shared/services/mind_server/mind_server_providers.dart';

class JoinWorldButton extends ConsumerWidget {
  const JoinWorldButton({required this.isProminent, super.key});

  final bool isProminent;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final l10n = context.l10n;
    final isOnline = ref.watch(mindServerConnectionProvider).value ?? false;

    return RouteOpener(
      openRoute: (context) => showDialog<void>(
        context: context,
        builder: (_) => const JoinWorldDialog(),
      ),
      builder: (_, open) {
        final onPressed = isOnline ? open : null;
        final label = Text(l10n.joinWorld);

        return isProminent
            ? FilledButton(onPressed: onPressed, child: label)
            : OutlinedButton(onPressed: onPressed, child: label);
      },
    );
  }
}
