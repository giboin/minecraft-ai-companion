import 'package:flutter/cupertino.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:mindmine/app/navigation/routes.dart';
import 'package:mindmine/modules/hello_world/infra/hello_world_providers.dart';
import 'package:mindmine/shared/services/local_storage/local_storage_providers.dart';
import 'package:mindmine_theme/mindmine_theme.dart';

class CheatcodesScreen extends ConsumerWidget {
  const CheatcodesScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final theme = Theme.of(context);

    return Scaffold(
      appBar: AppBar(title: const Text('Cheatcodes')),
      backgroundColor: theme.colors.muted,
      body: ListView(
        children: [
          CupertinoListSection.insetGrouped(
            backgroundColor: theme.colors.muted,
            header: const Text('Examples'),
            children: [
              CupertinoListTile(
                title: const Text('Hello world'),
                trailing: const CupertinoListTileChevron(),
                onTap: () => context.go(Routes.helloWorld.location),
              ),
            ],
          ),
          CupertinoListSection.insetGrouped(
            backgroundColor: theme.colors.muted,
            header: const Text('Storage'),
            children: [
              CupertinoListTile(
                title: const Text('Clear local storage'),
                trailing: const Icon(Icons.delete_outline),
                onTap: () {
                  ref.read(localStorageServiceProvider).clear();
                  ref.invalidate(helloCountProvider);
                  ScaffoldMessenger.of(context).showSnackBar(
                    const SnackBar(content: Text('Local storage cleared')),
                  );
                },
              ),
            ],
          ),
        ],
      ),
    );
  }
}
