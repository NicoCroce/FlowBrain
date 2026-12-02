<?php

use Illuminate\Support\Facades\Schedule;

Schedule::command('reminders:send')->weeklyOn(1, '8:00');
