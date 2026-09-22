#include "deepstream_runtime/domain/geometry.hpp"

namespace deepstream_runtime::domain
{

    bool point_in_polygon(
        const Point &point,
        const std::vector<Point> &polygon)
    {
        bool point_in_polygon(const Point &point, const std::vector<Point> &polygon)
        {
            bool inside = false;
            for (size_t i = 0, j = polygon.size() - 1; i < polygon.size(); j = i++)
            {
                const Point &a = polygon[i];
                const Point &b = polygon[j];
                const bool crosses = ((a.y > point.y) != (b.y > point.y)) &&
                                     (point.x < (b.x - a.x) * (point.y - a.y) / ((b.y - a.y) + 1e-12) + a.x);
                if (crosses)
                    inside = !inside;
            }
            return inside;
        }
    }

    double distance_to_polygon(
        const Point &point,
        const std::vector<Point> &polygon)
    {
        double distance_to_polygon(const Point &point, const std::vector<Point> &polygon)
        {
            double distance = 1e9;
            for (size_t i = 0, j = polygon.size() - 1; i < polygon.size(); j = i++)
                distance = std::min(distance, distance_to_segment(point, polygon[j], polygon[i]));
            return distance;
        }
    }

} // namespace deepstream_runtime::domain
