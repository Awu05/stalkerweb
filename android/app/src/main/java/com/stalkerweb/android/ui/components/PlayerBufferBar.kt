package com.stalkerweb.android.ui.components

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.layout.height
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.unit.dp
import androidx.media3.common.C
import androidx.media3.common.Player
import com.stalkerweb.android.data.repo.bufferBarFractions
import com.stalkerweb.android.ui.theme.SwColors
import kotlinx.coroutines.delay

/**
 * A slim buffer bar under a player's picture: the played part solid, the
 * loaded part translucent. Live uses a rolling window around the playhead
 * (there is no duration to scale against); VOD's own seek bar carries it.
 */
@Composable
fun PlayerBufferBar(player: Player?, modifier: Modifier = Modifier) {
    var position by remember { mutableLongStateOf(0L) }
    var buffered by remember { mutableLongStateOf(0L) }
    var duration by remember { mutableLongStateOf(0L) }
    var live by remember { mutableStateOf(false) }

    LaunchedEffect(player) {
        while (true) {
            player?.let { p ->
                position = p.currentPosition.coerceAtLeast(0L)
                val ahead = (p.totalBufferedDuration.takeIf { it != C.TIME_UNSET } ?: 0L).coerceAtLeast(0L)
                buffered = maxOf(p.bufferedPosition, position + ahead)
                live = p.isCurrentMediaItemLive
                duration = if (live) 0L else p.duration.takeIf { it != C.TIME_UNSET && it > 0L } ?: 0L
            }
            delay(500)
        }
    }

    val fractions = bufferBarFractions(position, buffered, duration)
    val track = Color.White.copy(alpha = 0.2f)
    val loaded = Color.White.copy(alpha = 0.45f)
    val played = SwColors.PrimaryLight

    Canvas(modifier.height(3.dp)) {
        val radius = size.height / 2
        drawRoundRect(color = track, cornerRadius = CornerRadius(radius, radius))
        if (fractions.buffered > 0f) {
            drawRoundRect(
                color = loaded,
                size = Size(size.width * fractions.buffered, size.height),
                cornerRadius = CornerRadius(radius, radius),
            )
        }
        if (fractions.played > 0f) {
            drawRoundRect(
                color = played,
                size = Size(size.width * fractions.played, size.height),
                cornerRadius = CornerRadius(radius, radius),
            )
        }
        fractions.playhead?.let { at ->
            drawRect(
                color = played,
                topLeft = Offset(size.width * at - 1.dp.toPx(), 0f),
                size = Size(2.dp.toPx(), size.height),
            )
        }
    }
}
