"""Chat channels module with plugin architecture."""

from mytutoros.partners.channels.base import BaseChannel
from mytutoros.partners.channels.manager import ChannelManager

__all__ = ["BaseChannel", "ChannelManager"]
