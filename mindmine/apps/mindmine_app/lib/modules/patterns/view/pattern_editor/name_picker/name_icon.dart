import 'package:flutter/material.dart';
import 'package:mindmine/modules/patterns/domain/models/name_option.dart';
import 'package:mindmine/modules/patterns/view/pattern_editor/name_picker/cycling_item_icon.dart';
import 'package:mindmine/shared/view/item_icon.dart';
import 'package:mindmine/shared/view/pixel_sprite/food_sprite.dart';
import 'package:mindmine/shared/view/pixel_sprite/pixel_icon.dart';
import 'package:mindmine_theme/mindmine_theme.dart';

const _parameterMark = '=';
const _unknownName = '';

class NameIcon extends StatelessWidget {
  const NameIcon({
    required this.option,
    required this.agentName,
    required this.size,
    super.key,
  });

  final NameOption? option;
  final String? agentName;
  final double size;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);

    return switch (option) {
      ParameterNameOption() => SizedBox.square(
        dimension: size,
        child: ColoredBox(
          color: theme.colors.secondary,
          child: Center(
            child: ExcludeSemantics(
              child: Text(
                _parameterMark,
                style: theme.textStyles.label(
                  color: theme.colors.secondaryForeground,
                ),
              ),
            ),
          ),
        ),
      ),
      ManyNameOption(kind: .meals) => PixelIcon(sprite: foodSprite, size: size),
      ManyNameOption(kind: .tier, :final items) => ItemIcon(
        agentName: agentName,
        itemName: items.firstOrNull ?? _unknownName,
        size: size,
      ),
      ManyNameOption(kind: .variants, :final items) => CyclingItemIcon(
        agentName: agentName,
        itemNames: items,
        size: size,
      ),
      ItemNameOption(:final look?) => Stack(
        children: [
          ItemIcon(agentName: agentName, itemName: look.base, size: size),
          ItemIcon(
            agentName: agentName,
            itemName: look.overlay,
            size: size,
            tint: look.tint,
          ),
        ],
      ),
      ItemNameOption(:final name) => ItemIcon(
        agentName: agentName,
        itemName: name,
        size: size,
      ),
      null => ItemIcon(
        agentName: agentName,
        itemName: _unknownName,
        size: size,
      ),
    };
  }
}
