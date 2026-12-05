import 'package:flutter/material.dart';
import 'package:mindmine/l10n/l10n.dart';
import 'package:mindmine/modules/agents/domain/models/agent_state.dart';
import 'package:mindmine/modules/agents/view/agent_inventory/equipment_slot.dart';
import 'package:mindmine/modules/agents/view/agent_inventory/inventory_layout.dart';
import 'package:mindmine_theme/mindmine_theme.dart';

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
    final mainHand = inventory.equipment.mainHand;
    final slotsText = '${inventory.usedSlots}/${inventory.totalSlots}';

    return GlassPanel(
      child: Column(
        crossAxisAlignment: .stretch,
        children: [
          Wrap(
            alignment: .spaceBetween,
            crossAxisAlignment: .center,
            spacing: theme.spacing.s3,
            runSpacing: theme.spacing.s1,
            children: [
              Text(l10n.inventoryTitle, style: theme.textStyles.label()),
              Text(
                l10n.equipmentSlot(
                  l10n.equipmentMainHand,
                  mainHand == null
                      ? l10n.equipmentNone
                      : prettyItemName(mainHand),
                ),
                style: theme.textStyles.caption(
                  color: theme.colors.mutedForeground,
                ),
              ),
              Text(
                slotsText,
                semanticsLabel: '${l10n.statInventorySlots} $slotsText',
                style: theme.textStyles.data(
                  color: theme.colors.mutedForeground,
                ),
              ),
            ],
          ),
          const AppGap.g3(),
          LayoutBuilder(
            builder: (_, constraints) => Align(
              alignment: .centerLeft,
              child: InventoryLayout(
                agentName: agentName,
                inventory: inventory,
                width: constraints.maxWidth,
              ),
            ),
          ),
        ],
      ),
    );
  }
}
