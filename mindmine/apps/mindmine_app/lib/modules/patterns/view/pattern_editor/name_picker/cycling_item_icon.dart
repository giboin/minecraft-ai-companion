import 'dart:async';

import 'package:fast_immutable_collections/fast_immutable_collections.dart';
import 'package:flutter/material.dart';
import 'package:mindmine/shared/view/item_icon.dart';

// ignore: mindmine_lints/avoid_comments, a workaround
// The game's recipe book shows each variant of a slot for a second in turn.
const _variantTime = Duration(seconds: 1);
const _noItem = '';

class CyclingItemIcon extends StatefulWidget {
  const CyclingItemIcon({
    required this.agentName,
    required this.itemNames,
    required this.size,
    super.key,
  });

  final String? agentName;
  final IList<String> itemNames;
  final double size;

  @override
  State<CyclingItemIcon> createState() => _CyclingItemIconState();
}

class _CyclingItemIconState extends State<CyclingItemIcon> {
  Timer? _timer;
  int _variant = 0;

  @override
  void initState() {
    super.initState();
    _timer = Timer.periodic(_variantTime, (_) => setState(() => _variant += 1));
  }

  @override
  void dispose() {
    _timer?.cancel();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final isStill = MediaQuery.disableAnimationsOf(context);
    final count = widget.itemNames.length;
    final variant = isStill || count == 0 ? 0 : _variant % count;
    final itemName = widget.itemNames.getOrNull(variant) ?? _noItem;

    return ItemIcon(
      agentName: widget.agentName,
      itemName: itemName,
      size: widget.size,
    );
  }
}
