import 'dart:async';

import 'package:fast_immutable_collections/fast_immutable_collections.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/experimental/mutation.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:mindmine/l10n/l10n.dart';
import 'package:mindmine/modules/agents/domain/models/agent_reply.dart';
import 'package:mindmine/modules/agents/domain/models/game_world.dart';
import 'package:mindmine/modules/agents/infra/agents_providers.dart';
import 'package:mindmine/modules/agents/infra/mutations/server_mutations.dart';
import 'package:mindmine/modules/agents/view/join_world/join_world_address_form.dart';
import 'package:mindmine/modules/agents/view/settings_dialog/settings_dialog_frame.dart';
import 'package:mindmine_theme/mindmine_theme.dart';

class JoinWorldDialog extends ConsumerWidget {
  const JoinWorldDialog({super.key});

  Future<void> _joinWorld(
    BuildContext context,
    WidgetRef ref,
    String host,
    int port,
  ) async {
    final join = await runJoinWorld(ref, host: host, port: port);
    if (join.isAccepted && context.mounted) Navigator.of(context).pop();
  }

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final theme = Theme.of(context);
    final l10n = context.l10n;
    final worlds$ = ref.watch(gameWorldsProvider);
    final worlds = worlds$.value ?? const IList<GameWorld>.empty();
    final creation = ref.watch(joinWorldMutation);
    final (isJoining, error) = switch (creation) {
      MutationPending() => (true, null),
      MutationSuccess(
        value: AgentReply(isAccepted: false, :final refusalReason),
      ) =>
        (false, refusalReason ?? l10n.agentCreationRefused),
      MutationIdle() || MutationSuccess() || MutationError() => (false, null),
    };
    final status = switch ((
      worlds$.isLoading,
      worlds$.hasError,
      worlds.isEmpty,
    )) {
      (true, _, _) => l10n.worldsLoading,
      (false, true, _) => l10n.worldsLoadError,
      (false, false, true) => l10n.worldsEmpty,
      (false, false, false) => null,
    };

    return SettingsDialogFrame(
      title: l10n.joinWorld,
      hint: l10n.joinWorldHint,
      actions: [
        OutlinedButton(
          onPressed: worlds$.isLoading
              ? null
              : () => ref.invalidate(gameWorldsProvider),
          child: Text(l10n.worldsSearch),
        ),
      ].lock,
      body: Column(
        crossAxisAlignment: .stretch,
        children: [
          Expanded(
            child: status != null
                ? Center(
                    child: Semantics(
                      liveRegion: true,
                      child: Text(
                        status,
                        style: theme.textStyles.body(
                          color: theme.colors.mutedForeground,
                        ),
                      ),
                    ),
                  )
                : ListView.separated(
                    itemCount: worlds.length,
                    separatorBuilder: (_, _) => const AppGap.g2(),
                    itemBuilder: (context, index) {
                      final world = worlds[index];
                      final port = '${world.port}';

                      return ListTile(
                        key: ValueKey((world.host, world.port)),
                        title: Text(world.name),
                        subtitle: Text(switch (world.version) {
                          final version? => l10n.worldDetails(version, port),
                          null => l10n.worldPort(port),
                        }),
                        trailing: FilledButton(
                          onPressed: isJoining
                              ? null
                              : () => unawaited(
                                  _joinWorld(
                                    context,
                                    ref,
                                    world.host,
                                    world.port,
                                  ),
                                ),
                          child: Text(
                            l10n.worldJoin,
                            semanticsLabel: l10n.worldJoinLabel(world.name),
                          ),
                        ),
                      );
                    },
                  ),
          ),
          const AppGap.g3(),
          JoinWorldAddressForm(
            isJoining: isJoining,
            onJoin: (host, port) =>
                unawaited(_joinWorld(context, ref, host, port)),
          ),
          if (error != null) ...[
            const AppGap.g2(),
            Semantics(
              liveRegion: true,
              child: Text(
                error,
                style: theme.textStyles.body(color: theme.colors.destructive),
              ),
            ),
          ],
        ],
      ),
    );
  }
}
