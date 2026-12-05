import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:mindmine/modules/agents/infra/agents_providers.dart';
import 'package:mindmine_theme/mindmine_theme.dart';

const itemIconSize = 32.0;

class ItemIcon extends ConsumerWidget {
  const ItemIcon({required this.agentName, required this.itemName, super.key});

  final String agentName;
  final String itemName;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final icon = ref.watch(
      itemIconProvider(agentName: agentName, itemName: itemName),
    );

    return Image(
      image: icon,
      width: itemIconSize,
      height: itemIconSize,
      fit: .contain,
      filterQuality: .none,
      excludeFromSemantics: true,
      errorBuilder: (_, _, _) => const _MissingItemIcon(),
    );
  }
}

class _MissingItemIcon extends StatelessWidget {
  const _MissingItemIcon();

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);

    return SizedBox.square(
      dimension: itemIconSize,
      child: ColoredBox(
        color: theme.colors.input,
        child: Center(
          child: ExcludeSemantics(
            child: Text(
              '?',
              style: theme.textStyles.caption(
                color: theme.colors.mutedForeground,
              ),
            ),
          ),
        ),
      ),
    );
  }
}
