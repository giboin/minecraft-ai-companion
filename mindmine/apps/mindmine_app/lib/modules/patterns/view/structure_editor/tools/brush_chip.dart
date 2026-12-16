import 'package:fast_immutable_collections/fast_immutable_collections.dart';
import 'package:flutter/material.dart';
import 'package:mindmine/l10n/l10n.dart';
import 'package:mindmine/modules/patterns/domain/usecases/preview_name.dart';
import 'package:mindmine/shared/view/item_icon.dart';
import 'package:mindmine_theme/mindmine_theme.dart';

const _chipSize = 48.0;
const _iconSize = 28.0;
const _pickedWidth = 2.0;

class BrushChip extends StatelessWidget {
  const BrushChip({
    required this.block,
    required this.args,
    required this.agentName,
    required this.isPicked,
    required this.onPicked,
    super.key,
  });

  final String block;
  final IMap<String, String> args;
  final String? agentName;
  final bool isPicked;
  final VoidCallback onPicked;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final l10n = context.l10n;

    return Tooltip(
      message: block,
      child: AppTap(
        onTap: onPicked,
        semanticLabel: l10n.structureTakeBlock(block),
        child: Container(
          width: _chipSize,
          height: _chipSize,
          decoration: BoxDecoration(
            color: theme.colors.input,
            borderRadius: const .all(.circular(ThemeSurfaces.wellRadius)),
            border: .all(
              color: isPicked ? theme.colors.primary : theme.colors.border,
              width: isPicked ? _pickedWidth : 1,
            ),
          ),
          alignment: .center,
          child: ItemIcon(
            agentName: agentName,
            itemName: previewName(block, args),
            size: _iconSize,
          ),
        ),
      ),
    );
  }
}
