import 'package:collection/collection.dart';
import 'package:flutter/material.dart';
import 'package:mindmine/l10n/l10n.dart';
import 'package:mindmine/modules/agents/domain/models/agent_state.dart';
import 'package:mindmine/modules/agents/view/agent_inventory/equipment_slot.dart';
import 'package:mindmine/modules/agents/view/agent_inventory/equipment_sprites.dart';
import 'package:mindmine/modules/agents/view/agent_inventory/inventory_metrics.dart';
import 'package:mindmine/modules/agents/view/agent_inventory/inventory_slot.dart';
import 'package:mindmine/modules/agents/view/agent_inventory/item_icon.dart';

const _armorRowCount = 4;

class InventoryLayout extends StatelessWidget {
  const InventoryLayout({
    required this.agentName,
    required this.inventory,
    required this.width,
    super.key,
  });

  final String agentName;
  final AgentInventory inventory;
  final double width;

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    final isStacked = isInventoryStacked(width);
    final slotSize = inventorySlotSize(width: width, isStacked: isStacked);
    final equipment = inventory.equipment;
    final armorSlots = [
      for (final (slotLabel, itemName, ghostSprite) in [
        (l10n.equipmentHead, equipment.helmet, helmetGhostSprite),
        (l10n.equipmentChest, equipment.chestplate, chestplateGhostSprite),
        (l10n.equipmentLegs, equipment.leggings, leggingsGhostSprite),
        (l10n.equipmentFeet, equipment.boots, bootsGhostSprite),
      ])
        EquipmentSlot(
          agentName: agentName,
          slotLabel: slotLabel,
          itemName: itemName,
          ghostSprite: ghostSprite,
          size: slotSize,
        ),
    ];
    final offHandSlot = EquipmentSlot(
      agentName: agentName,
      slotLabel: l10n.equipmentOffHand,
      itemName: equipment.offHand,
      ghostSprite: shieldGhostSprite,
      size: slotSize,
    );
    final storage = _StorageGrid(
      agentName: agentName,
      inventory: inventory,
      slotSize: slotSize,
    );

    return isStacked
        ? Column(
            crossAxisAlignment: .start,
            spacing: inventoryGroupGap,
            children: [
              Row(
                mainAxisSize: .min,
                spacing: inventorySlotGap,
                children: [...armorSlots, offHandSlot],
              ),
              storage,
            ],
          )
        : Row(
            mainAxisSize: .min,
            crossAxisAlignment: .start,
            children: [
              Column(
                mainAxisSize: .min,
                spacing: inventorySlotGap,
                children: armorSlots,
              ),
              const SizedBox(width: inventorySlotGap),
              Padding(
                // ignore: mindmine_lints/avoid_comments, a workaround
                // The off hand goes next to the feet, as in the game.
                padding: .only(
                  top: (_armorRowCount - 1) * (slotSize + inventorySlotGap),
                ),
                child: offHandSlot,
              ),
              const SizedBox(width: inventoryGroupGap),
              storage,
            ],
          );
  }
}

class _StorageGrid extends StatelessWidget {
  const _StorageGrid({
    required this.agentName,
    required this.inventory,
    required this.slotSize,
  });

  final String agentName;
  final AgentInventory inventory;
  final double slotSize;

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    final mainHand = inventory.equipment.mainHand;
    final items = inventory.itemCounts.entries.sortedBy((item) => item.key);
    final slotCount = inventorySlotCount(
      storageSlots: inventory.storageSlots,
      itemCount: items.length,
    );
    final slots = [
      for (final slotIndex in Iterable<int>.generate(slotCount))
        switch (items.elementAtOrNull(slotIndex)) {
          MapEntry(key: final itemName, value: final count) => InventorySlot(
            size: slotSize,
            label: switch (l10n.itemCount(prettyItemName(itemName), count)) {
              final itemLabel when itemName == mainHand => l10n.equipmentSlot(
                l10n.equipmentMainHand,
                itemLabel,
              ),
              final itemLabel => itemLabel,
            },
            isHeld: itemName == mainHand,
            count: count,
            child: ItemIcon(
              agentName: agentName,
              itemName: itemName,
              size: slotSize * slotIconFactor,
            ),
          ),
          null => InventorySlot(
            size: slotSize,
            label: null,
            isHeld: false,
            child: null,
          ),
        },
    ];

    return Column(
      mainAxisSize: .min,
      crossAxisAlignment: .start,
      spacing: inventorySlotGap,
      children: [
        for (final rowSlots in slots.slices(inventoryColumnCount))
          Row(
            mainAxisSize: .min,
            spacing: inventorySlotGap,
            children: rowSlots,
          ),
      ],
    );
  }
}
