import 'package:collection/collection.dart';
import 'package:flutter/material.dart';
import 'package:mindmine/l10n/l10n.dart';
import 'package:mindmine/modules/agents/domain/models/agent_state.dart';
import 'package:mindmine/modules/agents/view/agent_card/item_icon.dart';
import 'package:mindmine_theme/mindmine_theme.dart';

const _itemWidth = 140.0;
const _slotRadius = 6.0;

String _prettyItemName(String itemName) => itemName.replaceAll('_', ' ');

class AgentInventoryPanel extends StatelessWidget {
  const AgentInventoryPanel({
    required this.agentName,
    required this.inventory,
    super.key,
  });

  final String agentName;
  final AgentInventory inventory;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final l10n = context.l10n;
    final equipment = inventory.equipment;
    final slots = [
      (l10n.equipmentHead, equipment.helmet),
      (l10n.equipmentChest, equipment.chestplate),
      (l10n.equipmentLegs, equipment.leggings),
      (l10n.equipmentFeet, equipment.boots),
      (l10n.equipmentMainHand, equipment.mainHand),
    ];
    final items = inventory.itemCounts.entries.sortedBy((item) => item.key);

    return Column(
      crossAxisAlignment: .start,
      children: [
        Text(l10n.inventoryTitle, style: theme.textStyles.bodyStrong()),
        const AppGap.g2(),
        Wrap(
          spacing: theme.spacing.s2,
          runSpacing: theme.spacing.s2,
          children: [
            for (final (slotLabel, itemName) in slots)
              _ItemTile(
                agentName: agentName,
                itemName: itemName,
                label: l10n.equipmentSlot(
                  slotLabel,
                  itemName == null
                      ? l10n.equipmentNone
                      : _prettyItemName(itemName),
                ),
              ),
          ],
        ),
        const AppGap.g2(),
        if (items.isEmpty)
          Text(l10n.inventoryEmpty, style: theme.textStyles.body())
        else
          Wrap(
            spacing: theme.spacing.s2,
            runSpacing: theme.spacing.s2,
            children: [
              for (final MapEntry(key: itemName, value: count) in items)
                _ItemTile(
                  agentName: agentName,
                  itemName: itemName,
                  label: l10n.itemCount(_prettyItemName(itemName), count),
                ),
            ],
          ),
      ],
    );
  }
}

class _ItemTile extends StatelessWidget {
  const _ItemTile({
    required this.agentName,
    required this.itemName,
    required this.label,
  });

  final String agentName;
  final String? itemName;
  final String label;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final itemName = this.itemName;

    return Container(
      width: MediaQuery.textScalerOf(context).scale(_itemWidth),
      padding: theme.edgeInsets.p2,
      decoration: BoxDecoration(
        color: theme.colors.background,
        border: .all(color: theme.colors.border),
        borderRadius: const .all(.circular(_slotRadius)),
      ),
      child: Column(
        children: [
          if (itemName == null)
            const SizedBox.square(dimension: itemIconSize)
          else
            ItemIcon(agentName: agentName, itemName: itemName),
          const AppGap.g1(),
          Text(
            label,
            maxLines: 2,
            overflow: .ellipsis,
            textAlign: .center,
            style: theme.textStyles.caption(),
          ),
        ],
      ),
    );
  }
}
