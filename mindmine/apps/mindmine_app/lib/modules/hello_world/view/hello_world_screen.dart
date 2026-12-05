import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:mindmine/modules/hello_world/infra/hello_world_providers.dart';
import 'package:mindmine_theme/mindmine_theme.dart';

class HelloWorldScreen extends ConsumerWidget {
  const HelloWorldScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final theme = Theme.of(context);

    return Scaffold(
      appBar: AppBar(title: const Text('Hello world')),
      body: Center(
        child: Column(
          mainAxisSize: .min,
          children: [
            Text(
              ref.watch(helloWorldProvider),
              style: theme.textStyles.headline(),
            ),
            const AppGap.g4(),
            Text(
              'MMKV count: ${ref.watch(helloCountProvider)}',
              style: theme.textStyles.body(),
            ),
            const AppGap.g4(),
            ThemeFilledButton(
              onPressed: () =>
                  ref.read(helloCountProvider.notifier).increment(),
              label: 'Increment',
            ),
          ],
        ),
      ),
    );
  }
}
