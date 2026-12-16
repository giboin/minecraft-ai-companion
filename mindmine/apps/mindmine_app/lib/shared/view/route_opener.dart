import 'dart:async';

import 'package:flutter/widgets.dart';

class RouteOpener extends StatefulWidget {
  const RouteOpener({
    required this.openRoute,
    required this.builder,
    super.key,
  });

  final Future<void> Function(BuildContext context) openRoute;
  final Widget Function(BuildContext context, VoidCallback open) builder;

  @override
  State<RouteOpener> createState() => _RouteOpenerState();
}

class _RouteOpenerState extends State<RouteOpener> {
  bool _isOpen = false;

  Future<void> _open() async {
    if (_isOpen) return;
    _isOpen = true;
    await widget.openRoute(context);
    _isOpen = false;
  }

  @override
  Widget build(BuildContext context) {
    return widget.builder(context, () => unawaited(_open()));
  }
}
