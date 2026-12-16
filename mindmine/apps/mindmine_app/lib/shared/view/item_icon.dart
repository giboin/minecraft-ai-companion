import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:mindmine/shared/services/mind_server/mind_server_providers.dart';
import 'package:mindmine_theme/mindmine_theme.dart';

class ItemIcon extends ConsumerWidget {
  const ItemIcon({
    required this.agentName,
    required this.itemName,
    required this.size,
    this.tint,
    super.key,
  });

  final String? agentName;
  final String itemName;
  final double size;
  final Color? tint;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final icon = ref.watch(
      itemIconProvider(agentName: agentName, itemName: itemName),
    );

    return Image(
      image: icon,
      width: size,
      height: size,
      fit: .contain,
      filterQuality: .none,
      color: tint,
      colorBlendMode: .modulate,
      excludeFromSemantics: true,
      errorBuilder: (_, _, _) => _MissingItemIcon(size: size),
    );
  }
}

class _MissingItemIcon extends StatelessWidget {
  const _MissingItemIcon({required this.size});

  final double size;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);

    return SizedBox.square(
      dimension: size,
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
