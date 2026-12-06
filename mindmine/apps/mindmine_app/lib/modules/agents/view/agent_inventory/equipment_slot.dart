import 'package:flutter/material.dart';
import 'package:mindmine/l10n/l10n.dart';
import 'package:mindmine/modules/agents/view/agent_inventory/inventory_slot.dart';
import 'package:mindmine/modules/agents/view/agent_inventory/item_icon.dart';
import 'package:mindmine/modules/agents/view/pixel_sprite/pixel_icon.dart';
import 'package:mindmine/modules/agents/view/pixel_sprite/pixel_sprite.dart';

const slotIconFactor = 0.62;

String prettyItemName(String itemName) => itemName.replaceAll('_', ' ');

class EquipmentSlot extends StatelessWidget {
  const EquipmentSlot({
    required this.agentName,
    required this.slotLabel,
    required this.itemName,
    required this.ghostSprite,
    required this.size,
    super.key,
  });

  final String agentName;
  final String slotLabel;
  final String? itemName;
  final PixelSprite ghostSprite;
  final double size;

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    final itemName = this.itemName;
    final iconSize = size * slotIconFactor;

    return InventorySlot(
      size: size,
      label: l10n.equipmentSlot(
        slotLabel,
        itemName == null ? l10n.equipmentNone : prettyItemName(itemName),
      ),
      isHeld: false,
      child: itemName == null
          ? PixelIcon(sprite: ghostSprite, size: iconSize)
          : ItemIcon(agentName: agentName, itemName: itemName, size: iconSize),
    );
  }
}
