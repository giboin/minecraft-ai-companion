import 'dart:async';
import 'dart:io';

import 'package:flutter/foundation.dart';
import 'package:flutter/scheduler.dart';

const _backgroundVariable = 'MINDMINE_BACKGROUND';
const _framePeriod = Duration(milliseconds: 100);

// ignore: mindmine_lints/avoid_comments, a workaround
/// A debug build launched by a test tool with MINDMINE_BACKGROUND set opens
/// behind the user's windows, where Flutter stops drawing: frames are forced
/// so that what the tool taps and reads keeps up. A release build never runs
/// this.
void keepDrawingInBackground() {
  if (!kDebugMode || !Platform.environment.containsKey(_backgroundVariable)) {
    return;
  }
  Timer.periodic(
    _framePeriod,
    (_) => SchedulerBinding.instance.scheduleForcedFrame(),
  );
}
