import 'package:flutter/foundation.dart';
import 'package:flutter/widgets.dart';

class StopAtExit extends StatefulWidget {
  const StopAtExit({required this.onExit, required this.child, super.key});

  final AsyncCallback onExit;
  final Widget child;

  @override
  State<StopAtExit> createState() => _StopAtExitState();
}

class _StopAtExitState extends State<StopAtExit> {
  late final AppLifecycleListener _exitListener;

  @override
  void initState() {
    super.initState();
    // ignore: mindmine_lints/avoid_comments, a workaround
    // A helper is another process: it does not stop with the app.
    _exitListener = AppLifecycleListener(
      onExitRequested: () async {
        await widget.onExit();

        return .exit;
      },
    );
  }

  @override
  void dispose() {
    _exitListener.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => widget.child;
}
